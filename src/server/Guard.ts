import type { IncomingMessage, ServerResponse } from 'node:http'
import { gzipSync } from 'node:zlib'

const MaxBody = 256 * 1024

const LoopbackAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

const LocalHosts = new Set(['localhost', '127.0.0.1', '[::1]'])

export function RefuseWrite(request: IncomingMessage, anywhere = false): string | null
{
    const outside = RefuseOutside(request, anywhere)
    if (outside !== null) return outside
    if (!(request.headers['content-type'] ?? '').startsWith('application/json')) return 'Send JSON.'
    return null
}

export function RefuseOutside(request: IncomingMessage, anywhere = false): string | null
{
    if (!anywhere)
    {
        if (!LoopbackAddresses.has(request.socket.remoteAddress ?? '')) return 'Changes are only accepted from the machine running Codespace. Start it with --allow-writes to change that.'
        const host = (request.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
        if (!LocalHosts.has(host)) return `Changes are only accepted when Codespace is reached as localhost (this request used "${host}"). Start it with --allow-writes to change that.`
    }
    const origin = request.headers.origin
    const target = (request.headers['x-forwarded-host'] ?? request.headers.host ?? '').toString()
    if (origin !== undefined)
    {
        // A malformed Origin, such as the literal "null", is a cross-site request, not a server error.
        let originHost: string
        try { originHost = new URL(origin).host }
        catch { return 'Cross-site requests are refused.' }
        if (originHost !== target) return 'Cross-site requests are refused.'
    }
    return null
}

export function RefuseRemoteRead(request: IncomingMessage): string | null
{
    if (!LoopbackAddresses.has(request.socket.remoteAddress ?? '')) return 'The folder picker is only available on the machine running Codespace.'
    const host = (request.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
    if (!LocalHosts.has(host)) return `The folder picker is only available on this machine, as localhost (this request used "${host}").`
    return null
}

const MinCompressed = 1024

export function SendJson(response: ServerResponse, status: number, body: unknown, request?: IncomingMessage): void
{
    const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' }
    let payload = Buffer.from(JSON.stringify(body))
    if (request !== undefined)
    {
        headers.Vary = 'Accept-Encoding'
        if (payload.length >= MinCompressed && /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? '')))
        {
            payload = gzipSync(payload)
            headers['Content-Encoding'] = 'gzip'
        }
    }
    response.writeHead(status, headers)
    response.end(payload)
}

export async function ReadJsonAsync(request: IncomingMessage): Promise<Record<string, unknown>>
{
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request)
    {
        size += (chunk as Buffer).length
        if (size > MaxBody) throw new Error('Request too large')
        chunks.push(chunk as Buffer)
    }
    const text = Buffer.concat(chunks).toString('utf8')
    if (text === '') return {}
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
}
