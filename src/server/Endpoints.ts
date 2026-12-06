// A host that frames the map trusts these labels, so a wrong one can show a file the host would hide.
type EndpointAccess = 'read' | 'file' | 'agent' | 'write' | 'local'

export interface IEndpoint
{
    method: 'GET' | 'POST' | 'DELETE'
    path: string
    access: EndpointAccess
    fileParams?: readonly string[]
    stream?: boolean
}

export interface IEndpointList
{
    version: 1
    endpoints: IEndpoint[]
}

export const Endpoints: readonly IEndpoint[] = [
    { method: 'GET', path: '/api/endpoints', access: 'read' },
    { method: 'GET', path: '/api/tools', access: 'read' },
    { method: 'GET', path: '/api/repo', access: 'read' },
    { method: 'POST', path: '/api/repo', access: 'local' },
    { method: 'GET', path: '/api/browse', access: 'local' },
    { method: 'GET', path: '/api/files', access: 'read' },
    { method: 'GET', path: '/api/bootstrap', access: 'read' },
    { method: 'GET', path: '/api/changes', access: 'read' },
    { method: 'GET', path: '/api/diff', access: 'file', fileParams: ['path', 'paths'] },
    { method: 'GET', path: '/api/history', access: 'read' },
    { method: 'GET', path: '/api/source', access: 'file', fileParams: ['path'] },
    { method: 'GET', path: '/api/blocks', access: 'file', fileParams: ['path'] },
    { method: 'GET', path: '/api/blocks/outline', access: 'file', fileParams: ['path'] },
    { method: 'POST', path: '/api/blocks/summaries', access: 'local' },
    { method: 'GET', path: '/api/architecture', access: 'read' },
    { method: 'GET', path: '/api/architecture/summary', access: 'read' },
    { method: 'POST', path: '/api/architecture', access: 'write' },
    { method: 'DELETE', path: '/api/architecture', access: 'write' },
    { method: 'GET', path: '/api/graph', access: 'read' },
    { method: 'GET', path: '/api/ingest/status', access: 'read' },
    { method: 'GET', path: '/api/ingest/refine', access: 'read' },
    { method: 'POST', path: '/api/ingest/next', access: 'agent' },
    { method: 'GET', path: '/api/design', access: 'agent' },
    { method: 'POST', path: '/api/design', access: 'write' },
    { method: 'GET', path: '/api/health', access: 'read' },
    { method: 'GET', path: '/api/neighbours', access: 'read' },
    { method: 'GET', path: '/api/flows', access: 'read' },
    { method: 'POST', path: '/api/flows', access: 'write' },
    { method: 'GET', path: '/api/view', access: 'read' },
    { method: 'POST', path: '/api/view', access: 'write' },
    { method: 'GET', path: '/api/view/events', access: 'read', stream: true },
    { method: 'GET', path: '/api/activity', access: 'local' },
    { method: 'POST', path: '/api/activity', access: 'local' },
    { method: 'GET', path: '/api/chat', access: 'local' },
    { method: 'POST', path: '/api/chat', access: 'local' },
]
