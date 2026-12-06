import { homedir } from 'node:os'
import { join } from 'node:path'
import { InMemoryCredentialStore } from '@earendil-works/pi-ai'
import
{
    createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager,
    type AgentSession, type AgentSessionEvent,
} from '@earendil-works/pi-coding-agent'
import { Instructions, type IInstructionPlaces } from './Instructions.ts'
import { ReadModelSettings, type IModelSettings } from './ModelSettings.ts'
import { ActivityRelay, Clip } from './Activity.ts'
import type { IActivity } from '../../public/data/activity.ts'
import type { ChatEvent, IChatLine, IChatSummary, IChatState } from '../../public/chat/chatwire.ts'

export type { ChatEvent, IChatLine, IChatSummary, IChatState }

const Tools = ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls']

const ProviderId = 'codespace'

const AgentDir = join(homedir(), '.codespace', 'agent')

const MaxDetail = 160

const MaxChats = 30

interface IChatOptions
{
    agentDir?: string
    openSession?: (sessions: SessionManager) => Promise<AgentSession>
    activity?: (activity: IActivity) => void
    files?: () => Promise<ReadonlySet<string>>
}

const DescribePrompt = 'Describe this repository for the map, or bring its description up to date if it was ' +
    'described before: the same loop does both, handing back only what is new or changed. Start by running install, as ' +
    'your instructions say. Then run the status, next, and apply loop from your ' +
    'instructions, applying each batch as you go, until next reports "remaining": 0, folders last. Declare the layers ' +
    'first if there are none, and the subsystems with the folder summaries. Then do the second pass from your instructions: run refine, and improve the ' +
    'layers and subsystems from what it finds, unless nothing changed. Then write the design, the way your instructions ' +
    'say: run the design pass, read every page of its overview and decide from the files themselves what the data ' +
    'and operations are, covering every working subsystem, apply operations and data until it reports "remaining": 0, and address any real gaps or issues reported ' +
    'in "review" (at most two review passes). Do not stop to ask me anything; when it is done, tell me in a few lines ' +
    'how you split it into subsystems and layers, the final breakCount, what the second pass changed, and the operations ' +
    'and data you wrote.'

const RefinePrompt = 'This repository is already described. Do the second pass from your instructions: run refine, ' +
    'and improve the layers and subsystems from what it finds, until breakCount is 0 or every break left has been read ' +
    'and judged. Do not stop to ask me anything; when it is done, tell me in a few lines what you changed, the final ' +
    'breakCount, and which breaks you left and why.'


export class Chat
{
    private readonly root: () => string

    private readonly places: Omit<IInstructionPlaces, 'root'>

    private readonly notify: (event: ChatEvent) => void

    private readonly readSettings: () => IModelSettings

    private readonly agentDir: string

    private readonly openSession: (sessions: SessionManager) => Promise<AgentSession>

    private readonly activity: ActivityRelay | null

    private runtime: ModelRuntime | null = null

    private session: AgentSession | null = null

    private sessionRoot = ''

    private busy = false

    public constructor(root: () => string, places: Omit<IInstructionPlaces, 'root'>, notify: (event: ChatEvent) => void, readSettings: () => IModelSettings = () => ReadModelSettings(process.env), options: IChatOptions = {})
    {
        this.root = root
        this.places = places
        this.notify = notify
        this.readSettings = readSettings
        this.agentDir = options.agentDir ?? AgentDir
        this.openSession = options.openSession ?? ((sessions) => this.OpenAsync(sessions))
        this.activity = options.activity === undefined || options.files === undefined ? null : new ActivityRelay(root, options.files, options.activity)
    }

    public async StateAsync(): Promise<IChatState>
    {
        const settings = this.readSettings()
        this.ForgetOtherRepo()
        return {
            model: `${settings.model} at ${settings.baseUrl}`,
            problem: settings.apiKey === undefined ? `No model key: ${settings.keySource}. Set CODESPACE_MODEL_API_KEY or CODESPACE_MODEL_KEY_FILE.` : '',
            busy: this.busy,
            current: this.session?.sessionId ?? '',
            lines: this.session === null ? [] : ChatLines(this.session.messages),
            chats: await this.ListAsync(),
        }
    }

    public async SendAsync(text: string): Promise<void>
    {
        if (this.busy)
        {
            throw new Error('A reply is still under way; stop it or wait.')
        }
        if (text.trim() === '')
        {
            throw new Error('The message is empty.')
        }
        this.ForgetOtherRepo()
        this.busy = true
        try
        {
            this.session ??= await this.openSession(SessionManager.create(this.root(), this.ChatDir()))
        }
        catch (error)
        {
            this.busy = false
            throw error
        }

        const session = this.session
        this.notify({ kind: 'start' })
        session.prompt(text)
            .then(() => this.Finish(session.agent.state.errorMessage))
            .catch((error: unknown) => this.Finish(error instanceof Error ? error.message : String(error)))
    }

    public async DescribeAsync(): Promise<void>
    {
        if (this.busy)
        {
            throw new Error('The chat is busy; stop its reply or wait, then try again.')
        }
        await this.CloseAsync()
        this.notify({ kind: 'changed' })
        await this.SendAsync(DescribePrompt)
    }

    public async RefineAsync(): Promise<void>
    {
        if (this.busy)
        {
            throw new Error('The chat is busy; stop its reply or wait, then try again.')
        }
        await this.CloseAsync()
        this.notify({ kind: 'changed' })
        await this.SendAsync(RefinePrompt)
    }

    public async StopAsync(): Promise<void>
    {
        await this.session?.abort()
    }

    public async NewAsync(): Promise<void>
    {
        await this.CloseAsync()
        this.notify({ kind: 'changed' })
    }

    public async ResumeAsync(id: string): Promise<void>
    {
        const found = (await SessionManager.list(this.root(), this.ChatDir())).find((chat) => chat.id === id)
        if (found === undefined)
        {
            throw new Error('That chat is not one of this repository\'s.')
        }
        await this.CloseAsync()
        this.busy = true
        try
        {
            this.session = await this.openSession(SessionManager.open(found.path, this.ChatDir(), this.root()))
        }
        finally
        {
            this.busy = false
        }
        this.notify({ kind: 'changed' })
    }

    private async CloseAsync(): Promise<void>
    {
        if (this.session !== null)
        {
            await this.session.abort().catch(() => {})
            this.session.dispose()
        }
        this.session = null
        this.busy = false
    }

    private ForgetOtherRepo(): void
    {
        if (this.session === null || this.sessionRoot === this.root() || this.busy)
        {
            return
        }
        this.session.dispose()
        this.session = null
    }

    private async OpenAsync(sessions: SessionManager): Promise<AgentSession>
    {
        const settings = this.readSettings()
        if (settings.apiKey === undefined)
        {
            throw new Error(`No model key: ${settings.keySource}.`)
        }
        const root = this.root()

        this.runtime ??= await ModelRuntime.create({
            credentials: new InMemoryCredentialStore(),
            modelsPath: null,
            modelsStorePath: join(this.agentDir, 'models-store.json'),
            refreshOnCreate: false,
        })
        this.runtime.registerProvider(ProviderId, {
            name: 'Codespace',
            baseUrl: settings.baseUrl,
            apiKey: settings.apiKey,
            api: 'openai-completions',
            models: [{
                id: settings.model, name: settings.model, reasoning: false, input: ['text'],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow: settings.contextWindow, maxTokens: settings.maxTokens,
            }],
        })
        const model = this.runtime.getModel(ProviderId, settings.model)
        if (model === undefined)
        {
            throw new Error(`The model ${settings.model} could not be registered.`)
        }

        // The repository's own AGENTS.md is still read; the person's pi extensions and skills are not.
        const settingsManager = SettingsManager.inMemory({ compaction: { enabled: true }, retry: { enabled: true, maxRetries: 2 } })
        const resourceLoader = new DefaultResourceLoader({
            cwd: root, agentDir: this.agentDir, settingsManager,
            noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
            appendSystemPrompt: [Instructions({ root, ...this.places })],
        })
        await resourceLoader.reload()

        const { session } = await createAgentSession({
            cwd: root, agentDir: this.agentDir, model, modelRuntime: this.runtime, thinkingLevel: 'off',
            tools: Tools, resourceLoader, sessionManager: sessions, settingsManager,
        })
        session.subscribe((event) => this.Relay(event))
        this.sessionRoot = root
        return session
    }

    private Relay(event: AgentSessionEvent): void
    {
        this.activity?.Handle(event)
        if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta')
        {
            this.notify({ kind: 'text', delta: event.assistantMessageEvent.delta })
        }
        else if (event.type === 'tool_execution_start')
        {
            this.notify({ kind: 'tool', name: event.toolName, detail: ToolDetail(event.toolName, event.args) })
        }
        else if (event.type === 'tool_execution_end')
        {
            this.notify({ kind: 'tool-end', name: event.toolName, error: event.isError })
        }
    }

    private Finish(error: string | undefined): void
    {
        this.busy = false
        this.activity?.End()
        this.notify(error ? { kind: 'end', error } : { kind: 'end' })
    }

    private async ListAsync(): Promise<IChatSummary[]>
    {
        try
        {
            const chats = await SessionManager.list(this.root(), this.ChatDir())
            return chats
                .filter((chat) => chat.messageCount > 0)
                .sort((leftChat, rightChat) => rightChat.modified.getTime() - leftChat.modified.getTime())
                .slice(0, MaxChats)
                .map((chat) => ({ id: chat.id, title: Clip(chat.name ?? chat.firstMessage, 70) || 'Untitled' }))
        }
        catch
        {
            return []
        }
    }

    private ChatDir(): string
    {
        return join(this.agentDir, 'chats', this.root().replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, ''))
    }
}

export function ChatLines(messages: readonly unknown[]): IChatLine[]
{
    const lines: IChatLine[] = []
    const toolLines = new Map<string, IChatLine>()
    for (const message of messages as Array<{ role?: string, content?: unknown, toolCallId?: string, isError?: boolean, errorMessage?: string }>)
    {
        if (message.role === 'user')
        {
            const text = TextOf(message.content)
            if (text !== '')
            {
                lines.push({ role: 'user', text })
            }
        }
        else if (message.role === 'assistant' && Array.isArray(message.content))
        {
            for (const part of message.content as Array<{ type?: string, text?: string, name?: string, id?: string, arguments?: unknown }>)
            {
                if (part.type === 'text' && part.text !== undefined && part.text.trim() !== '')
                {
                    lines.push({ role: 'assistant', text: part.text.trim() })
                }
                else if (part.type === 'toolCall' && part.name !== undefined && part.name !== '')
                {
                    const line: IChatLine = { role: 'tool', tool: part.name, text: ToolDetail(part.name, part.arguments) }
                    lines.push(line)
                    if (part.id !== undefined && part.id !== '')
                    {
                        toolLines.set(part.id, line)
                    }
                }
            }
            if (message.errorMessage !== undefined && message.errorMessage !== '')
            {
                lines.push({ role: 'error', text: message.errorMessage })
            }
        }
        else if (message.role === 'toolResult' && message.isError && message.toolCallId)
        {
            const line = toolLines.get(message.toolCallId)
            if (line)
            {
                line.role = 'error'
            }
        }
    }
    return lines
}

export function ToolDetail(name: string, args: unknown): string
{
    const given = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>
    const mainArgument = given.command ?? given.path ?? given.pattern ?? given.file_path
    if (typeof mainArgument === 'string')
    {
        return Clip(mainArgument, MaxDetail) || name
    }
    return Object.keys(given).length === 0 ? name : Clip(JSON.stringify(given), MaxDetail)
}

function TextOf(content: unknown): string
{
    if (typeof content === 'string')
    {
        return content.trim()
    }
    if (!Array.isArray(content))
    {
        return ''
    }
    return content.filter((part) => part?.type === 'text').map((part) => String(part.text)).join('\n').trim()
}
