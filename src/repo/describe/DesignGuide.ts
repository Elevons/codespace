export function DesignGuide(cliPath: string, repoRoot: string): string
{
    const cli = cliPath
    const root = repoRoot
    return `Pass 3, design. Run:
  node --experimental-transform-types ${cli} design --repo ${root}
Work through the stage it reports (read every overview page first). Data is what is kept or
passed between steps (a type crossing a boundary, a store, saved state, a message), held in the few
files that define or store it. An operation is one thing the software does, from one entry point
to one outcome, as 3-8 steps that read and write data. Name both in the person's words, sentence
case ("Calendar event", "Connect an account"), never a code identifier, even with its humps split.
Every described file, tests and docs included, ends up in an operation step's
"files" or a data entry's "files". Keep each step's files to the few that do that work: the
map draws them as the step's slabs.
  { "data": { "Snapshot": { "summary", "layer", "files" } },
    "operations": { "Read a repository": { "summary", "reads", "writes",
      "steps": [ { "text": "plain words, no code names", "files": [...] } ], "rules" } } }
Rules only for what the code enforces; never invent one.`
}
