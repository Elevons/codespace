import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

export const DefaultBaseUrl = 'https://openrouter.ai/api/v1'

export const DefaultModel = 'deepseek/deepseek-v4.1-flash'

const DefaultKeyName = 'MODEL_API_KEY'
const DefaultContextWindow = 131_072
const DefaultMaxTokens = 16_384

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
        contextWindow: PositiveNumber(env.CODESPACE_MODEL_CONTEXT) ?? DefaultContextWindow,
        maxTokens: PositiveNumber(env.CODESPACE_MODEL_MAX_TOKENS) ?? DefaultMaxTokens,
    }

    const directKey = Trimmed(env.CODESPACE_MODEL_API_KEY)
    const keyFilePath = Trimmed(env.CODESPACE_MODEL_KEY_FILE)
    if (directKey !== undefined)
    {
        settings.apiKey = directKey
        settings.keySource = 'CODESPACE_MODEL_API_KEY'
    }
    else if (keyFilePath !== undefined)
    {
        const keyName = Trimmed(env.CODESPACE_MODEL_KEY_NAME) ?? DefaultKeyName
        try
        {
            settings.apiKey = Trimmed(parseEnv(readText(keyFilePath))[keyName])
            settings.keySource = settings.apiKey === undefined ? `${keyName} is not set in ${keyFilePath}` : `${keyName} from ${keyFilePath}`
        }
        catch (error)
        {
            settings.keySource = `${keyFilePath} could not be read: ${(error as Error).message}`
        }
    }
    return settings
}

function Trimmed(value: string | undefined): string | undefined
{
    const trimmedValue = value?.trim()
    return trimmedValue === undefined || trimmedValue === '' ? undefined : trimmedValue
}

function PositiveNumber(value: string | undefined): number | undefined
{
    const parsedNumber = Number(value)
    return Number.isInteger(parsedNumber) && parsedNumber > 0 ? parsedNumber : undefined
}
