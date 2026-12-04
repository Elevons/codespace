import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

export const DefaultBaseUrl = 'https://openrouter.ai/api/v1'

export const DefaultModel = 'deepseek/deepseek-v4.1-flash'

const DefaultKeyName = 'MODEL_API_KEY'

export interface IModelSettings
{
    baseUrl: string
    model: string
    apiKey: string | undefined
    keySource: string
    contextWindow: number
    maxTokens: number
}

export function ReadModelSettings(env: Readonly<Record<string, string | undefined>>, readText: (path: string) => string = (path) => readFileSync(path, 'utf8')): IModelSettings
{
    const settings: IModelSettings = {
        baseUrl: (Trimmed(env.CODESPACE_MODEL_BASE_URL) ?? DefaultBaseUrl).replace(/\/+$/, ''),
        model: Trimmed(env.CODESPACE_MODEL) ?? DefaultModel,
        apiKey: undefined,
        keySource: 'none',
        contextWindow: PositiveNumber(env.CODESPACE_MODEL_CONTEXT) ?? 131_072,
        maxTokens: PositiveNumber(env.CODESPACE_MODEL_MAX_TOKENS) ?? 16_384,
    }

    const direct = Trimmed(env.CODESPACE_MODEL_API_KEY)
    const file = Trimmed(env.CODESPACE_MODEL_KEY_FILE)
    if (direct !== undefined)
    {
        settings.apiKey = direct
        settings.keySource = 'CODESPACE_MODEL_API_KEY'
    }
    else if (file !== undefined)
    {
        const name = Trimmed(env.CODESPACE_MODEL_KEY_NAME) ?? DefaultKeyName
        try
        {
            settings.apiKey = Trimmed(parseEnv(readText(file))[name])
            settings.keySource = settings.apiKey === undefined ? `${name} is not set in ${file}` : `${name} from ${file}`
        }
        catch (error)
        {
            settings.keySource = `${file} could not be read: ${(error as Error).message}`
        }
    }
    return settings
}

function Trimmed(value: string | undefined): string | undefined
{
    const trimmed = value?.trim()
    return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

function PositiveNumber(value: string | undefined): number | undefined
{
    const number = Number(value)
    return Number.isInteger(number) && number > 0 ? number : undefined
}
