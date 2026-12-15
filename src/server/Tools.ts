import { DefaultDesignSize } from '../repo/describe/DesignReview.ts'
import { DefaultBatch, MaxBatchSize } from '../repo/describe/Ingest.ts'
import { DefaultRefineSize } from '../repo/describe/Refine.ts'
import { BlockOutlineLimit, DiffByteLimit, DiffPathLimit, MaxFileNote, MaxNote, MaxShown, MaxTitle } from '../repo/ShowLimits.ts'
import { ActivityKinds, MaxActivityPaths, MaxActivityText } from '../../public/data/activity.ts'
import { MapLenses, MaxFlowName, OpenKinds } from '../../public/data/flows.ts'
import { MaxNeighbourDepth } from '../../public/data/neighbours.ts'
import { MaxContextPaths } from '../../public/data/context.ts'
import { BlockArgument, ConceptsArgument, LinksArgument, MarksArgument } from './MarkSchema.ts'
import { MarkShapes } from '../../public/data/marks.ts'
import { TAG_VOCABULARY } from '../../public/core/tags.ts'

interface IToolParameters
{
    type: 'object'
    properties: Record<string, unknown>
    required?: string[]
    additionalProperties: false
}

export interface IMapTool
{
    name: string
    description: string
    method: 'GET' | 'POST'
    path: string
    fixed?: Record<string, unknown>
    parameters: IToolParameters
    writes: boolean
}

export interface IToolList
{
    version: 1
    repoQuery: { name: 'repo', description: string }
    tools: IMapTool[]
}

export const RepoQueryDescription = 'The absolute path of the repository to read. Without it, a call reads the server repository. Only this machine can open a new repository.'

const NoArguments: IToolParameters = { type: 'object', properties: {}, additionalProperties: false }

const PathArgument = (description: string): Record<string, unknown> => ({ type: 'string', description })

const SizeArgument = (fallback: number): Record<string, unknown> =>
{
    return {
        type: 'integer', minimum: 1, maximum: MaxBatchSize, description: `The number of items to return. The default is ${fallback}. The maximum is ${MaxBatchSize}.`,
    }
}

const DesignEntry = { type: ['object', 'null'] }

const SummaryEntry = { type: ['object', 'null'], properties: { summary: { type: ['string', 'null'] } }, additionalProperties: false }

const SubsystemEntry = {
    type: ['object', 'null'],
    properties: {
        summary: { type: ['string', 'null'] },
        folders: { type: ['array', 'null'], items: { type: 'string' }, description: 'The folders the subsystem owns. A file belongs to the subsystem whose folder is the longest prefix of its path. A folder is listed once.' },
    },
    additionalProperties: false,
}

const SystemEntry = {
    type: ['object', 'null'],
    properties: {
        summary: { type: ['string', 'null'], description: 'One sentence on what the system is for.' },
        subsystems: { type: ['array', 'null'], items: { type: 'string' }, description: 'The declared subsystems this system groups. A subsystem belongs to one system only.' },
    },
    additionalProperties: false,
}

const FileEntry = {
    type: 'object',
    properties: {
        summary: { type: ['string', 'null'], description: 'One plain sentence that tells the purpose of the file. Do not tell how it works.' },
        layer: { type: ['string', 'null'], description: 'A layer that the layers list declares. A layer is the level or role of the file in the stack.' },
        tags: { type: ['array', 'null'], items: { type: 'string' }, description: `Tags from this list: ${TAG_VOCABULARY.join(', ')}.` },
        notes: {
            type: ['object', 'null'], additionalProperties: { type: ['string', 'null'], maxLength: MaxNote },
            description: 'What the declarations in the file are for, by name: "Name" for a class or function, "Class.member" for a member, and "Name:1", "Name:2" for the steps of a function in order. These notes replace comments in the code. A note set to null is removed. The notes are merged with the notes that the file has.',
        },
        replaceNotes: { type: 'boolean', description: 'When true, the notes given replace all of the old notes of the file.' },
    },
    additionalProperties: false,
}

export const MapTools: readonly IMapTool[] = [
    {
        name: 'repo', method: 'GET', path: '/api/repo', writes: false, parameters: NoArguments,
        description: 'Returns the repository that the map reads, with its name and absolute root. Use this tool first.',
    },
    {
        name: 'switch_repo', method: 'POST', path: '/api/repo', writes: true,
        description: 'Changes the server repository to a different folder on this machine. All open pages show the new repository. The map removes the files that it shows. A call with repo cannot change the repository.',
        parameters: { type: 'object', properties: { path: PathArgument('The absolute path of the repository folder.') }, required: ['path'], additionalProperties: false },
    },
    {
        name: 'files', method: 'GET', path: '/api/files', writes: false, parameters: NoArguments,
        description: 'Returns every file path that the map knows. All paths are relative to the repository root. All other tools use the same paths.',
    },
    {
        name: 'architecture', method: 'GET', path: '/api/architecture', writes: false, parameters: NoArguments,
        description: 'Returns the architecture file. It has the layers and the subsystems with their folders. It has the summary, layer, and tags of each file. It has the summary of each folder. It has the operations and the data.',
    },
    {
        name: 'architecture_summary', method: 'GET', path: '/api/architecture/summary', writes: false, parameters: NoArguments,
        description: 'Returns a short table of contents of the architecture file. It has the subsystems with their folders, and the operations and the data with their summaries. It has no per-file entries. Use it first to find where a change belongs.',
    },
    {
        name: 'graph', method: 'GET', path: '/api/graph', writes: false,
        description: 'Returns the imports between files as pairs of paths. Give a folder to get only the imports in that folder.',
        parameters: { type: 'object', properties: { folder: PathArgument('A folder path. If you do not give a folder, the tool returns the imports of the full repository.') }, additionalProperties: false },
    },
    {
        name: 'source', method: 'GET', path: '/api/source', writes: false,
        description: 'Returns the text of one file. The answer is plain text, not JSON.',
        parameters: { type: 'object', properties: { path: PathArgument('The file path, relative to the repository root.') }, required: ['path'], additionalProperties: false },
    },
    {
        name: 'blocks', method: 'GET', path: '/api/blocks', writes: false,
        description: 'Returns the blocks that one file is made of: its imports, its groups of constants and types, and each function and class. Every function and class stays one block, however long it is. Each block has a summary, a kind, its line range, and the names of the other blocks it uses. Use a path from the files tool.',
        parameters: { type: 'object', properties: { path: PathArgument('The file path, relative to the repository root.') }, required: ['path'], additionalProperties: false },
    },
    {
        name: 'block_outline', method: 'GET', path: '/api/blocks/outline', writes: false,
        description: `Returns, for up to ${BlockOutlineLimit} files at once, the top-level blocks of each as a kind and a line range, with no summaries and no model call. Use it to see the shape of several files cheaply.`,
        parameters: { type: 'object', properties: { path: PathArgument('A file path, relative to the repository root. May be repeated, up to 64 paths in all.') }, required: ['path'], additionalProperties: false },
    },
    {
        name: 'changes', method: 'GET', path: '/api/changes', writes: false, parameters: NoArguments,
        description: 'Returns each file that changed after the last commit, with the number of changed lines. Outside git, the list is empty.',
    },
    {
        name: 'diff', method: 'GET', path: '/api/diff', writes: false,
        description: `Returns the text of the change since the last commit (git diff against HEAD) for up to ${DiffPathLimit} files, as files with a path, a diff, and a truncated flag (a diff over ${DiffByteLimit / 1024} KB is cut). A file with no change has an empty diff. Paths that are not files of the repository come back in unknown. Outside git every diff is empty.`,
        parameters: { type: 'object', properties: { path: PathArgument('One file path, relative to the repository root. May be repeated, up to 64 paths in all.') }, required: ['path'], additionalProperties: false },
    },
    {
        name: 'history', method: 'GET', path: '/api/history', writes: false, parameters: NoArguments,
        description: `Returns the repository's git history, oldest commit first, up to the last 400 commits: each has a hash, a date,
a subject, and the files it touched, named as they are today (a file that was renamed is credited to its current path).
Outside git the list is empty. Use it to see when a file appeared, what changed together, and where work has been going.`,
    },
    {
        name: 'health', method: 'GET', path: '/api/health', writes: false, parameters: NoArguments,
        description: `Returns the shape of the codebase: its files, lines, and imports, the imports that go up the layers,
the largest files, the files without a description, and values that look like keys in files that a browser can read.
It decides nothing: each item is a place to look.`,
    },
    {
        name: 'neighbours', method: 'GET', path: '/api/neighbours', writes: false,
        description: `Returns one file and the files around it: the files that it imports and the files that import it.
With depth 2, it also returns their neighbours. The answer is ordered by distance. Use it to see the small part of
a repository that one file belongs to.`,
        parameters: {
            type: 'object',
            properties: {
                path: PathArgument('The file path, relative to the repository root.'),
                depth: { type: 'integer', minimum: 1, maximum: MaxNeighbourDepth, description: `How many steps out to walk. The default is 1. The maximum is ${MaxNeighbourDepth}.` },
            },
            required: ['path'], additionalProperties: false,
        },
    },
    {
        name: 'shown', method: 'GET', path: '/api/view', writes: false, parameters: NoArguments,
        description: `Returns what the map is showing now: the files, blocks, marks and links it shows (shown), the files it isolates (isolated), and the files it selects (selected).
visible lists every one of those files' paths together, so it answers "which files are in the current view".
The answer carries no code of those files. Call file_context with one of the visible paths to read what that file imports and exports.
shown is null when the map shows no files, isolated when it isolates none, and selected when it selects none.`,
    },
    {
        name: 'file_context', method: 'GET', path: '/api/context', writes: false,
        description: `Returns, for the files named, what each one is and what it connects to: its summary, layer, and tags from the architecture file, and its imports (the files it imports) and exports (the names it offers other files).
Use it after shown to read the files in the current view, in one call with up to ${MaxContextPaths} of the visible paths.
A path that is not a file in the repository is listed in unknown and is left out.`,
        parameters: {
            type: 'object',
            properties: { path: PathArgument(`A file path, relative to the repository root. May be repeated, up to ${MaxContextPaths} paths in all.`) },
            required: ['path'], additionalProperties: false,
        },
    },
    {
        name: 'show', method: 'POST', path: '/api/view', fixed: { action: 'show' }, writes: true,
        description: `Highlights files on the map, with a note on each file. All open pages show them at the same time.
With trace, the files become numbered steps in the given order, with a route between the steps. A file can be in more than one step.
Each step is one file, so write the name of the function or method in its note. Without trace, the map only highlights the files.
A new call replaces the files that the map shows. The answer lists each unknown path. Correct those paths and send again.
A step may carry a block, the name of one declaration in its file, so the note explains that block. Marks, links, and concepts work as in the explain tool: a mark sits on a file, a step (0-based position in files), or a data entry, and its means text is drawn beside it; links are arrows between marks; concepts name what each shape stands for. The answer lists an unknown block as path#Name and an unknown anchor as file:path, step:N, or datum:name, and leaves it out. A bad shape, a duplicate id, or a link to a missing mark is refused.
Limits: ${MaxShown} files, ${MaxFileNote} characters for each file note, ${MaxTitle} characters for the title, and ${MaxNote} characters for the note.`,
        parameters: {
            type: 'object',
            properties: {
                title: { type: 'string', maxLength: MaxTitle, description: 'The title of the route, for example "How a request is served".' },
                note: { type: 'string', maxLength: MaxNote, description: 'One or two sentences about the full process.' },
                trace: { type: 'boolean', description: 'Set true to show the files as numbered steps with a route between them.' },
                files: {
                    type: 'array', minItems: 1, maxItems: MaxShown,
                    items: {
                        type: 'object',
                        properties: {
                            path: PathArgument('The file path, relative to the repository root.'),
                            note: { type: 'string', maxLength: MaxFileNote, description: 'What occurs in this file at this step.' },
                            block: BlockArgument,
                        },
                        required: ['path'], additionalProperties: false,
                    },
                },
                marks: MarksArgument,
                links: LinksArgument,
                concepts: ConceptsArgument,
            },
            required: ['files'], additionalProperties: false,
        },
    },
    {
        name: 'explain', method: 'POST', path: '/api/view', fixed: { action: 'explain' }, writes: true,
        description: `Draws shapes and arrows on the map to explain an idea. Use this tool whenever a picture makes an explanation clearer than words alone: put a shape on the part of the system it stands for, write what it means in "means", and join shapes with links to show what flows or happens between them. No files are needed.
Each mark sits on a file (at.file), on a data entry the architecture file declares (at.datum), or on a step of the route the map is showing (at.step, 0-based). Shapes: ${MarkShapes.join(', ')}. Each mark has a unique id, a means sentence, and an optional color such as #ff8800. Links are arrows from one mark to another, each with its means sentence.
Use the shapes as concepts: in "concepts", name what each shape stands for, one concept per shape, and give every mark of that idea that shape. For example a box for a component, a sphere for stored data, a torus for a loop. The map shows a key of the shapes and their concepts, and each shape takes one color, so leave the colors out when concepts already tell the marks apart.
The answer lists each anchor that does not exist as file:path, datum:name, or step:N and leaves it out. A bad shape, a duplicate id, or a link to a missing mark is refused.
A new call replaces the explanation and whatever else the map was showing. Use explain_clear to remove it, or show to highlight a route of files as well.`,
        parameters: {
            type: 'object',
            properties: {
                title: { type: 'string', maxLength: MaxTitle, description: 'The heading the map shows above the explanation, for example "How the cache works".' },
                note: { type: 'string', maxLength: MaxNote, description: 'One or two sentences about the idea.' },
                marks: MarksArgument,
                links: LinksArgument,
                concepts: ConceptsArgument,
            },
            required: ['marks'], additionalProperties: false,
        },
    },
    {
        name: 'explain_clear', method: 'POST', path: '/api/view', fixed: { action: 'clear' }, writes: true, parameters: NoArguments,
        description: 'Removes the shapes and arrows that explain an idea from the map, and any files or route that it shows.',
    },
    {
        name: 'isolate', method: 'POST', path: '/api/view', fixed: { action: 'isolate' }, writes: true,
        description: `Shows only the given files. The map hides every other file, so the given files stand alone on the map.
This is an ad-hoc filter, not a highlight: the files that stay are drawn as usual, and the Outliner lists only them.
A new call replaces the last isolation. Give an empty files list to remove the isolation and show every file again.
The answer lists each unknown path. Correct those paths and send again.
Limits: ${MaxShown} files.`,
        parameters: {
            type: 'object',
            properties: {
                files: {
                    type: 'array', minItems: 0, maxItems: MaxShown,
                    items: PathArgument('The file path, relative to the repository root.'),
                    description: 'The files to keep, or an empty list to remove the isolation.',
                },
            },
            required: ['files'], additionalProperties: false,
        },
    },
    {
        name: 'select', method: 'POST', path: '/api/view', fixed: { action: 'select' }, writes: true,
        description: `Selects one or more files at the same time, as if they were shift-clicked, and draws the import traces of every selected file.
The first file opens its block stack; the rest are added to the selection and listed beside it.
It clears any route the map was showing first, so the traces are visible. A new call replaces the selection.
The answer lists each unknown path. Correct those paths and send again.
Limits: ${MaxShown} files.`,
        parameters: {
            type: 'object',
            properties: {
                files: {
                    type: 'array', minItems: 1, maxItems: MaxShown,
                    items: PathArgument('The file path, relative to the repository root.'),
                    description: 'The files to select, in the order they should be chosen.',
                },
            },
            required: ['files'], additionalProperties: false,
        },
    },
    {
        name: 'focus', method: 'POST', path: '/api/view', fixed: { action: 'focus' }, writes: true,
        description: 'Selects one file or folder and moves the camera to it.',
        parameters: { type: 'object', properties: { path: PathArgument('A file or folder path, relative to the repository root. An empty path is the root.') }, required: ['path'], additionalProperties: false },
    },
    {
        name: 'clear', method: 'POST', path: '/api/view', fixed: { action: 'clear' }, writes: true, parameters: NoArguments,
        description: 'Removes all files that the map shows, and any shapes or arrows drawn on it to explain an idea.',
    },
    {
        name: 'open', method: 'POST', path: '/api/view', fixed: { action: 'open' }, writes: true,
        description: `Opens one thing on the map's design view, so the person sees what you mean. All open pages follow.
kind is operation, subsystem, or datum: name the operation, the subsystem, or the data entry to open. The name must be one the architecture file declares.
kind is root to go back to the whole campus. Opening an operation draws its steps, its folders, and its lifted files, and moves the camera to it.`,
        parameters: {
            type: 'object',
            properties: {
                kind: { type: 'string', enum: [...OpenKinds], description: 'What to open. Use root to close what is open.' },
                name: { type: 'string', description: 'The operation, subsystem, or data entry to open. Leave it out for root.' },
            },
            required: ['kind'], additionalProperties: false,
        },
    },
    {
        name: 'lens', method: 'POST', path: '/api/view', fixed: { action: 'lens' }, writes: true,
        description: `Chooses which map the design view draws. All open pages follow.
design draws the campus of operations. folders draws the city of folders and files. churn draws the campus with each operation tinted by the commits that touched its files.
The design view needs an architecture file with operations in it. Without them the map stays in the city.`,
        parameters: {
            type: 'object',
            properties: { lens: { type: 'string', enum: [...MapLenses], description: 'The map to draw.' } },
            required: ['lens'], additionalProperties: false,
        },
    },
    {
        name: 'filter', method: 'POST', path: '/api/view', fixed: { action: 'filter' }, writes: true,
        description: `Narrows the map to some subsystems and some layers, as the filter strip does. All open pages follow.
A name that the architecture file does not declare is listed in unknown and is left out. Empty lists show everything.
A new call replaces the last filter.`,
        parameters: {
            type: 'object',
            properties: {
                subsystems: { type: 'array', items: { type: 'string' }, description: 'The subsystems to keep, by name, or an empty list for all.' },
                layers: { type: 'array', items: { type: 'string' }, description: 'The layers to keep, by name, or an empty list for all.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'activity', method: 'GET', path: '/api/activity', writes: false,
        description: `Returns what the agents did in their current turn, oldest first: the files they read, searched, and edited, the commands they ran, and what they said.
live tells whether an agent is still working. agents lists every agent seen since the server started, newest first, with its latest file, its latest sentence, and whether its turn is over.
Give agent to get the trail and live of one agent only. The map draws the same activity as a pointer on the file in use.`,
        parameters: {
            type: 'object',
            properties: { agent: { type: 'string', description: 'The name of one agent, as listed in agents, to return its trail alone.' } },
            additionalProperties: false,
        },
    },
    {
        name: 'narrate', method: 'POST', path: '/api/activity', fixed: { kind: 'narrate' }, writes: true,
        description: `Pins one sentence on the map that tells what you are about to do. Name the files that you work on. The map shows the sentence in a pointer on the file, or on its operation or subsystem, for a few seconds.
Call it before a notable step, and keep it short. Your tool calls are drawn on the map by themselves, so do not narrate each one.
A path that is not a file in the repository is listed in unknown and is left out.`,
        parameters: {
            type: 'object',
            properties: {
                text: { type: 'string', maxLength: MaxActivityText, description: `One sentence of at most ${MaxActivityText} characters.` },
                paths: { type: 'array', maxItems: MaxActivityPaths, items: { type: 'string' }, description: 'The repository-relative files that the sentence is about.' },
                agent: { type: 'string', description: 'A short name for you, shown on the map. The default is agent.' },
            },
            required: ['text'], additionalProperties: false,
        },
    },
    {
        name: 'report_activity', method: 'POST', path: '/api/activity', writes: true,
        description: `Tells the map what you just read, searched, edited, ran or said, so the map lights those files with a pointer. Give the kind, and the files it was about.
For search, a folder path that ends in a slash is kept as a folder. For run and say, text is the command or the sentence. A path that is not a file in the repository is listed in unknown and is left out.
Use narrate instead to pin a sentence about what you are about to do.`,
        parameters: {
            type: 'object',
            properties: {
                kind: { type: 'string', enum: ActivityKinds.filter((kind) => kind !== 'narrate' && kind !== 'end'), description: 'What you did.' },
                paths: { type: 'array', maxItems: MaxActivityPaths, items: { type: 'string' }, description: 'The repository-relative files that it was about.' },
                text: { type: 'string', maxLength: MaxActivityText, description: `The command or the sentence, at most ${MaxActivityText} characters.` },
                agent: { type: 'string', description: 'A short name for you, shown on the map. The default is agent.' },
            },
            required: ['kind'], additionalProperties: false,
        },
    },
    {
        name: 'flows', method: 'GET', path: '/api/flows', writes: false, parameters: NoArguments,
        description: 'Returns the flows that the repository keeps. A flow is a list of files in order, with a note on each and optional blocks, marks and links, that the map can show again as a route.',
    },
    {
        name: 'tour', method: 'GET', path: '/api/flows', writes: false,
        description: `Drafts a tour to start with, from the descriptions that the architecture file already has.
It starts at the files with the entry tag, then follows their imports out, one file at a time. The answer is a flow that is not saved.
Save it with save_flow to keep it. The answer is null when too few files have a description.`,
        parameters: {
            type: 'object',
            properties: { draft: { type: 'boolean', description: 'Set true to draft a tour instead of listing the saved flows.' } },
            required: ['draft'], additionalProperties: false,
        },
    },
    {
        name: 'save_flow', method: 'POST', path: '/api/flows', fixed: { action: 'save' }, writes: true,
        description: `Saves a flow under its name, and replaces a flow with the same name.
Every path must be a file in the repository, and every block must be a declaration in its file. Marks, links, and concepts work as in show and explain: a mark sits on a file, a step (0-based position in files), or a data entry, its means text is drawn beside it, links join marks, and concepts name what each shape stands for. An unknown block or anchor is refused. When the flow names the same files as the map shows and gives no marks, the map saves the marks, links, and concepts it shows. A flow may name a design view instead of files, so a view of the campus is saved and comes back. When the flow gives no view, the map saves the design view it is opening now.
Use show_flow to draw it on the map.`,
        parameters: {
            type: 'object',
            properties: {
                flow: {
                    type: 'object',
                    properties: {
                        name: { type: 'string', maxLength: MaxFlowName, description: 'The name to save the flow under.' },
                        title: { type: 'string', maxLength: MaxTitle, description: 'The heading the map shows above the steps.' },
                        note: { type: 'string', maxLength: MaxNote, description: 'One or two sentences about the whole flow.' },
                        trace: { type: 'boolean', description: 'Set true to show the steps as a numbered route.' },
                        files: {
                            type: 'array', minItems: 0, maxItems: MaxShown,
                            items: {
                                type: 'object',
                                properties: {
                                    path: PathArgument('The file path, relative to the repository root.'),
                                    note: { type: 'string', maxLength: MaxFileNote, description: 'What happens in this file at this step.' },
                                    block: BlockArgument,
                                },
                                required: ['path'], additionalProperties: false,
                            },
                        },
                        marks: MarksArgument,
                        links: LinksArgument,
                        concepts: ConceptsArgument,
                        view: {
                            type: 'object',
                            description: 'The design view the flow opens: the map to draw, the thing to open, and the subsystems and layers to keep. Leave it out to save the view the map is opening now.',
                            properties: {
                                lens: { type: 'string', enum: [...MapLenses], description: 'The map to draw: the campus of operations, the city of folders, or the churn tinting.' },
                                open: {
                                    type: 'object',
                                    properties: {
                                        kind: { type: 'string', enum: [...OpenKinds], description: 'What to open. Use root for the whole campus.' },
                                        name: { type: 'string', maxLength: MaxFlowName, description: 'The operation, subsystem, or data entry to open.' },
                                    },
                                    required: ['kind'], additionalProperties: false,
                                },
                                filter: {
                                    type: 'object',
                                    properties: {
                                        subsystems: { type: 'array', items: { type: 'string' }, description: 'The subsystems to keep.' },
                                        layers: { type: 'array', items: { type: 'string' }, description: 'The layers to keep.' },
                                    },
                                    additionalProperties: false,
                                },
                            },
                            additionalProperties: false,
                        },
                    },
                    required: ['name'], additionalProperties: false,
                },
            },
            required: ['flow'], additionalProperties: false,
        },
    },
    {
        name: 'show_flow', method: 'POST', path: '/api/flows', fixed: { action: 'show' }, writes: true,
        description: 'Draws one saved flow on the map: its files as a route or as a set of highlighted files, the blocks, marks and links it kept, and the design view it kept. Every open page follows it.',
        parameters: { type: 'object', properties: { name: { type: 'string', maxLength: MaxFlowName, description: 'The name of the flow.' } }, required: ['name'], additionalProperties: false },
    },
    {
        name: 'delete_flow', method: 'POST', path: '/api/flows', fixed: { action: 'delete' }, writes: true,
        description: 'Deletes one saved flow. The answer lists the flows that remain.',
        parameters: { type: 'object', properties: { name: { type: 'string', maxLength: MaxFlowName, description: 'The name of the flow.' } }, required: ['name'], additionalProperties: false },
    },
    {
        name: 'ingest_status', method: 'GET', path: '/api/ingest/status', writes: false, parameters: NoArguments,
        description: 'Returns the number of files and folders that need a description, the number of layer breaks to refine, and what the design pass still needs (whether operations are written, and how many operations and data entries lack steps, inputs and outputs, a layer, or files, and how many files nothing names yet). It also returns the prompt that runs the whole ingest.',
    },
    {
        name: 'next', method: 'POST', path: '/api/ingest/next', writes: true,
        description: `Returns the next files that need a description. When all files have a description, it returns folders.
Each file has its source, its imports, the files that import it, its reason, its current entry, and the fields it needs.
The reason is new, changed, or incomplete. The tool moves the entries of moved files and writes the generated files first.
While files remain it also returns the guide that runs the whole ingest, so the design pass is not missed.
Write each entry with apply. Do this again until remaining is 0.`,
        parameters: { type: 'object', properties: { size: SizeArgument(DefaultBatch) }, additionalProperties: false },
    },
    {
        name: 'apply', method: 'POST', path: '/api/architecture', writes: true,
        description: `Writes entries to the architecture file. It writes all entries or no entries. If there is a problem, the answer lists each reason.
Each usual file entry needs a summary, a layer, and tags. Declare a layer before an entry uses it.
List the layers from the bottom layer to the top layer. A subsystem is a bundle of folders and a folder belongs to one subsystem; a system groups subsystems and a subsystem belongs to one system. Write the folder summaries, the subsystems, and the systems last.
Put explanations of classes, functions, and steps in the notes of a file entry. Do not write them as comments in the code.
The answer has the full architecture file and a list of notes.`,
        parameters: {
            type: 'object',
            properties: {
                layers: { type: 'array', items: { type: 'string' }, description: 'All layers, from the bottom layer to the top layer. This list replaces the old list.' },
                subsystems: { type: 'object', additionalProperties: SubsystemEntry, description: 'The subsystems to declare or change, by name: a summary and the folders each owns. Null removes one.' },
                systems: { type: 'object', additionalProperties: SystemEntry, description: 'The systems to declare or change, by name: a summary and the subsystems each groups. A subsystem belongs to one system only. Null removes one.' },
                files: { type: 'object', additionalProperties: FileEntry, description: 'The entry changes, by file path.' },
                folders: { type: 'object', additionalProperties: SummaryEntry, description: 'The folder summaries, by folder path. Null removes a summary.' },
                operations: { type: 'object', additionalProperties: DesignEntry, description: 'What the software does, by name, merged by name. Each has summary, reads and writes (data names), steps (each with text and files), files, and rules. Null removes one. A field set to null is removed. A list replaces the old list.' },
                data: { type: 'object', additionalProperties: DesignEntry, description: 'The data that is kept or passed, by name, merged by name: summary, layer, files (the few that define or hold it), and rules. Null removes one.' },
                renames: {
                    type: 'array', description: 'The entries to move to a new path, for a moved file. The tool applies these first.',
                    items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'], additionalProperties: false },
                },
                forget: { type: 'array', items: { type: 'string' }, description: 'The entries to remove, for files and folders that do not exist now.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'refine', method: 'GET', path: '/api/ingest/refine', writes: false,
        description: `The second pass. Use it after next returns 0 remaining. It returns the imports that go up the layers, grouped by pair of layers.
It also returns files that can go on a better layer, and problems with the layers and subsystems.
It does not change the architecture file. Read the files that it names. Write the changes with apply, and then use it again.`,
        parameters: { type: 'object', properties: { size: SizeArgument(DefaultRefineSize) }, additionalProperties: false },
    },
    {
        name: 'design', method: 'GET', path: '/api/design', writes: false,
        description: `The design pass. When no operations exist, it returns an overview of every described file (subsystem, layer, tags, summary, import counts), paged; read every page before you write the design.
When operations exist, it returns operations missing steps, step files, reads, or writes (with source and nearby imports), then data missing a layer or files, then the files no operation or data entry names yet ("place"), then operations and data whose files changed since they were written ("changed", with the changed paths and the current entry; apply it again to confirm or rewrite it), then a review of orphan data, overlaps, import divergences, and issues.
It does not change the architecture file. Write the operations and data with apply, and then use it again.`,
        parameters: { type: 'object', properties: { size: SizeArgument(DefaultDesignSize), page: { type: 'integer', minimum: 1, description: 'Which page of the file overview to return; given, the overview is returned at any stage.' } }, additionalProperties: false },
    },
    {
        name: 'save_operation', method: 'POST', path: '/api/design', fixed: { kind: 'operation' }, writes: true,
        description: `Creates or changes one operation in the architecture file, and saves it in the repository, so the map draws it and the person can ask for it again.
An operation is one thing the software does: it starts at one entry point or command and ends in one outcome, and it is never a whole subsystem.
Every file must be a file in the repository, and every data name must be an entry the architecture file already declares. A field left out keeps the value it has.
Set remove true to delete the operation. The answer is the saved entry.`,
        parameters: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'The operation name, in plain words, for example "Read a repository".' },
                summary: { type: 'string', description: 'One sentence on what the operation is for.' },
                files: { type: 'array', items: PathArgument('A file the operation lives in, relative to the repository root.'), description: 'The files the operation lives in.' },
                reads: { type: 'array', items: { type: 'string' }, description: 'The data the operation takes in, by entry name.' },
                writes: { type: 'array', items: { type: 'string' }, description: 'The data the operation puts out or changes, by entry name.' },
                steps: {
                    type: 'array',
                    description: 'Three to eight steps, in order, each saying what happens to which data.',
                    items: {
                        type: 'object',
                        properties: {
                            text: { type: 'string', description: 'What happens in this step, in plain words, naming no function, class, or file.' },
                            files: { type: 'array', items: PathArgument('A file that does this step.'), description: 'The files that do this step.' },
                        },
                        required: ['text'], additionalProperties: false,
                    },
                },
                rules: { type: 'array', items: { type: 'string' }, description: 'What the operation enforces or clearly intends. Leave it out when unsure.' },
                remove: { type: 'boolean', description: 'Set true to delete the operation instead of saving it.' },
            },
            required: ['name'], additionalProperties: false,
        },
    },
    {
        name: 'save_data', method: 'POST', path: '/api/design', fixed: { kind: 'data' }, writes: true,
        description: `Creates or changes one data entry in the architecture file, and saves it in the repository.
Data is what is kept or passed between steps: a type that crosses a boundary, a store, a world or session state, a file written to disk, a message on a stream. It is not a module, a class, a subsystem, or a folder.
Name it as a noun the person would use, and give the few files that define or hold it. The layer must be one the architecture file declares, since it is the layer the data is held on.
A field left out keeps the value it has. Set remove true to delete the entry.`,
        parameters: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'The data name, as a noun the person would use, for example "Snapshot".' },
                summary: { type: 'string', description: 'One sentence on what the data is.' },
                layer: { type: 'string', description: 'The layer the data is held on. It must be a layer the architecture file declares.' },
                files: { type: 'array', items: PathArgument('A file that defines or holds the data.'), description: 'The few files that define or hold the data.' },
                rules: { type: 'array', items: { type: 'string' }, description: 'What is always true of the data, where the code says so.' },
                remove: { type: 'boolean', description: 'Set true to delete the entry instead of saving it.' },
            },
            required: ['name'], additionalProperties: false,
        },
    },
    {
        name: 'save_subsystem', method: 'POST', path: '/api/design', fixed: { kind: 'subsystem' }, writes: true,
        description: `Creates or changes one subsystem in the architecture file, and saves it in the repository. A subsystem is a named bundle of folders.
Each folder must hold at least one file of the repository, and a folder belongs to one subsystem only, so a folder that another subsystem already owns is refused.
A file belongs to the subsystem whose folder is the longest prefix of its path. A field left out keeps the value it has. Set remove true to delete the subsystem.`,
        parameters: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'The subsystem name, for example "server".' },
                summary: { type: 'string', description: 'One sentence on what the subsystem is for.' },
                folders: { type: 'array', items: { type: 'string' }, description: 'The folders the subsystem owns, relative to the repository root.' },
                remove: { type: 'boolean', description: 'Set true to delete the subsystem instead of saving it.' },
            },
            required: ['name'], additionalProperties: false,
        },
    },
    {
        name: 'save_system', method: 'POST', path: '/api/design', fixed: { kind: 'system' }, writes: true,
        description: `Creates or changes one system in the architecture file, and saves it in the repository. A system groups subsystems into a larger part.
Every name must be a subsystem the architecture file already declares, and a subsystem belongs to one system only, so a subsystem that another system already groups is refused.
A field left out keeps the value it has. Set remove true to delete the system.`,
        parameters: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'The system name, for example "Map".' },
                summary: { type: 'string', description: 'One sentence on what the system is for.' },
                subsystems: { type: 'array', items: { type: 'string' }, description: 'The declared subsystems this system groups, by name.' },
                remove: { type: 'boolean', description: 'Set true to delete the system instead of saving it.' },
            },
            required: ['name'], additionalProperties: false,
        },
    },
]
