export function RefineGuide(cliPath: string, root: string): string
{
    const cli = cliPath
    return `Pass 2, refine. Run:
  node --experimental-transform-types ${cli} refine --repo ${root}
For each group of "breaks", read the files and decide which it is:
the layers are out of order (reorder them); a file is on the wrong layer (move it, but only
if the new layer names its job; a type-only break is fixed by moving the type down); or a
real cycle (leave it and say so). "moves" are candidates, not verdicts. Fix subsystem and
system "issues" too. Apply only the changes and rerun, for at most three rounds. Report what you
changed, the final breakCount, and each break you left and why.`
}
