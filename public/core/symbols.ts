
export const CODE_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|rb|go|rs|java|kt|kts|swift|cs|c|h|cc|cpp|hpp|php|vue|svelte|scala|dart|lua|ex|exs|erl|clj|jl|r|html?|css|scss|less|json|yaml|yml|svg|xml|md|sh|sql)$/;

export const TS_JS_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

interface ISymbolInfo
{
  name: string;
  line: number;
  code: string;
}

interface ISymbolTables
{
  functions: ISymbolInfo[];
  classes: ISymbolInfo[];
  interfaces: ISymbolInfo[];
  variables: ISymbolInfo[];
}

const member = /^\s+(?:(?:public|private|protected|static|readonly|abstract|async|override|declare|get|set)\s+)*([A-Za-z_$][\w$]*)\s*\??\s*([:(<=])/;

// A C# member names itself after its type, so the name is the word just before "(", "{", "=>", "=", or ";".
const csharpMember = /^\s+(?:(?:public|private|protected|internal|static|readonly|const|abstract|virtual|override|sealed|async|partial|unsafe|new|extern|volatile|required|event|ref|in|out|params)\s+)*[\w<>\[\],.?\s]*?\s*([A-Za-z_]\w*)\s*(?:<[^<>;{()]*>)?\s*(=>|\(|\{|;|=)/;

// The modifiers that can lead a C# type declaration, so the type can be told from the words before it.
const CSharpTypeModifiers = /^(?:(?:public|private|protected|internal|static|sealed|abstract|partial|readonly|unsafe|new|virtual|override|extern|ref)\s+)*/;

// The declaration's source: from its line to the closing brace of its block, or the line itself
// when it opens no block. A rough brace count is enough for the shapes this reads.
function SymbolBlock(lines: string[], start: number): string
{
  let depth = 0, opened = false;
  for (let lineIndex = start; lineIndex < lines.length; lineIndex++)
  {
    for (const character of lines[lineIndex])
    {
      if (character === "{")
      {
        depth++;
        opened = true;
      }
      else if (character === "}")
      {
        depth--;
      }
      else if (character === ";" && !opened && depth === 0)
      {
        return lines.slice(start, lineIndex + 1).join("\n");
      }
    }
    if (opened && depth <= 0)
    {
      return lines.slice(start, lineIndex + 1).join("\n");
    }
  }
  return lines.slice(start).join("\n");
}

// The brace depth just before each line, so a body line can be told from a member.
function ComputeDepthBefore(lines: string[]): number[]
{
  const depthBefore: number[] = [];
  let depth = 0;
  for (const line of lines)
  {
    depthBefore.push(depth);
    for (const character of line)
    {
      if (character === "{")
      {
        depth++;
      }
      else if (character === "}")
      {
        depth--;
      }
    }
  }
  return depthBefore;
}

// A top-level declaration: a function, a class or enum, an interface, or a variable. A class or
// interface opens a body, whose depth the later member scan reads.
function RecordTopLevelDeclaration(tables: ISymbolTables, bodies: number[], lines: string[], lineIndex: number, bodyDepth: number): void
{
  const line = lines[lineIndex].replace(/^export\s+(?:default\s+)?/, "").replace(CSharpTypeModifiers, "");
  let match: RegExpExecArray | null;
  if ((match = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/.exec(line)) ||
      (match = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=(?!=)[^=]*=>/.exec(line)) ||
      (match = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\b/.exec(line)))
  {
    tables.functions.push({ name: match[1], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) });
    return;
  }
  if ((match = /^(?:abstract\s+)?(?:class|struct|record(?:\s+(?:class|struct))?)\s+([A-Za-z_$][\w$]*)/.exec(line)) ||
      (match = /^enum\s+([A-Za-z_$][\w$]*)/.exec(line)))
  {
    tables.classes.push({ name: match[1], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) });
    bodies.push(bodyDepth + 1);
    return;
  }
  if ((match = /^interface\s+([A-Za-z_$][\w$]*)/.exec(line)))
  {
    tables.interfaces.push({ name: match[1], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) });
    bodies.push(bodyDepth + 1);
    return;
  }
  if ((match = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line)))
  {
    tables.variables.push({ name: match[1], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) });
  }
}

// Inside a class or interface body, an indented declaration is a member: a method (a function), or a field (a variable).
function RecordMemberDeclaration(tables: ISymbolTables, lines: string[], lineIndex: number, raw: string): void
{
  const ts = member.exec(raw);
  const csharp = csharpMember.exec(raw);
  // The TypeScript rule treats a generic member's "<" as its delimiter, but on a C# member that
  // "<" belongs to the type; when both fit and only C# reaches the real delimiter, prefer C#.
  const match = csharp !== null && (ts === null || (ts[2] === "<" && csharp[2] !== "<")) ? csharp : ts;
  if (match === null)
  {
    return;
  }
  const info = { name: match[1], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) };
  if (match[2] === "(" || match[2] === "<" || match[2] === "=>")
  {
    tables.functions.push(info);
  }
  else
  {
    tables.variables.push(info);
  }
}

// The functions, classes, interfaces, and variables a script declares, each with its source.
// A top-level declaration counts, and so does each method or field a class or interface body
// holds, so a codebase written as one class per file still lists its members.
export function SymbolsOf(text: string): { functions: ISymbolInfo[]; classes: ISymbolInfo[]; interfaces: ISymbolInfo[]; variables: ISymbolInfo[] }
{
  const lines = text.split("\n");
  const tables: ISymbolTables = { functions: [], classes: [], interfaces: [], variables: [] };
  const depthBefore = ComputeDepthBefore(lines);

  // The body depths of the classes and interfaces we are inside, innermost last. A line sitting at
  // the innermost body declares a member: a method (a function), or a field (a variable).
  const bodies: number[] = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++)
  {
    const raw = lines[lineIndex];
    // First we forget any body we have left. A lone "{" is the body opening, not a way out.
    while (bodies.length > 0 && depthBefore[lineIndex] < bodies[bodies.length - 1] && raw.trim() !== "{")
    {
      bodies.pop();
    }
    if (!/^\s/.test(raw) && raw !== "")
    {
      RecordTopLevelDeclaration(tables, bodies, lines, lineIndex, depthBefore[lineIndex]);
      continue;
    }
    if (bodies.length > 0 && depthBefore[lineIndex] === bodies[bodies.length - 1])
    {
      RecordMemberDeclaration(tables, lines, lineIndex, raw);
    }
  }
  return tables;
}
