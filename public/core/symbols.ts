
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

// The scope a line sits in: a class, struct, or interface body, where members live, or a namespace
// body, where types live. `depth` is the brace depth of the body itself, not of its opening line.
interface IScope
{
  depth: number;
  members: boolean;
}

const TsMemberWords = "public|private|protected|static|readonly|abstract|async|override|declare|get|set";

// A TypeScript member: the name is the word before its ":", "(", "<", or "=". The name is never a
// modifier, so a line led by one is not read as a member named after that modifier.
const member = new RegExp("^\\s+(?:(?:" + TsMemberWords + ")\\s+)*\\s*(?!(?:" + TsMemberWords + ")\\b)([A-Za-z_$][\\w$]*)\\s*\\??\\s*([:(<=])");

const CSharpWords = "public|private|protected|internal|static|readonly|const|abstract|virtual|override|sealed|async|partial|unsafe|new|extern|volatile|required|event|ref|in|out|params";

// A C# member names itself after its type, so the name is the word before its type parameters and
// its "(", "{", "=>", "=", or ";". The name is never a modifier: without that guard a tuple return
// type or a bare "static" would be read as the name.
const csharpMember = new RegExp("^\\s+(?:(?:" + CSharpWords + ")\\s+)*(?:[\\w<>\\[\\],.?()]+\\s+)*(?!(?:" + CSharpWords + ")\\b)([A-Za-z_]\\w*)\\s*(?:<[^<>;{()]*>)?\\s*(=>|\\(|\\{|;|=)");

// A C# type, past the modifiers that lead it, with the name after the keyword.
const csharpType = new RegExp("^(?:(?:" + CSharpWords + ")\\s+)*(class|struct|interface|enum|record(?:\\s+(?:class|struct))?)\\s+([A-Za-z_]\\w*)");

// A C# delegate, named before its parameter list, after its return type.
const csharpDelegate = new RegExp("^(?:(?:" + CSharpWords + ")\\s+)*delegate\\s+[\\w<>\\[\\],.?()\\s]*?\\s*([A-Za-z_]\\w*)\\s*\\(");

// A C# namespace, in the block form ("namespace App") or the file-scoped form ("namespace App;").
const csharpNamespace = /^namespace\s+[\w.]+/;

// The words a name sits behind when a member line carries no delimiter, as an Allman-style property.
const csharpBareName = new RegExp("^(?:(?:" + CSharpWords + ")\\s+)*[\\w<>\\[\\],.?()\\s]*?\\s*([A-Za-z_]\\w*)$");

// A declaration can lead with attributes in brackets ("[Fact]", "[JsonIgnore]"); they name nothing.
function WithoutAttributes(line: string): string
{
  return line.replace(/^\s*(?:\[[^\]]*\]\s*)*/, " ");
}

// Whether a declaration opens a brace body, at the line's end or on the line below it (Allman).
function OpensBody(lines: string[], lineIndex: number): boolean
{
  const line = WithoutAttributes(lines[lineIndex]).trim();
  if (line.endsWith("{"))
  {
    return true;
  }
  if (line.endsWith(";") || line.endsWith("=>") || line.endsWith("="))
  {
    return false;
  }
  for (let at = lineIndex + 1; at < lines.length; at++)
  {
    const next = lines[at].trim();
    if (next === "")
    {
      continue;
    }
    return next.startsWith("{");
  }
  return false;
}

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

// A declaration at the top level of the file or of a namespace body.
function RecordDeclaration(tables: ISymbolTables, scopes: IScope[], lines: string[], lineIndex: number, depth: number): void
{
  const line = WithoutAttributes(lines[lineIndex]).trim().replace(/^export\s+(?:default\s+)?/, "");
  let match: RegExpExecArray | null;
  if ((match = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/.exec(line)) ||
      (match = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=(?!=)[^=]*=>/.exec(line)) ||
      (match = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\b/.exec(line)))
  {
    tables.functions.push({ name: match[1], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) });
    return;
  }
  if (csharpNamespace.test(line))
  {
    // The block form opens a body whose types follow; the file-scoped form opens none of its own.
    if (OpensBody(lines, lineIndex))
    {
      scopes.push({ depth: depth + 1, members: false });
    }
    return;
  }
  if ((match = csharpType.exec(line)) !== null)
  {
    const table = match[1] === "interface" ? tables.interfaces : tables.classes;
    table.push({ name: match[2], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) });
    if (OpensBody(lines, lineIndex))
    {
      scopes.push({ depth: depth + 1, members: true });
    }
    return;
  }
  if ((match = csharpDelegate.exec(line)) !== null)
  {
    tables.classes.push({ name: match[1], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) });
    return;
  }
  if ((match = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line)) !== null)
  {
    tables.variables.push({ name: match[1], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) });
  }
}

// Inside a class, struct, or interface body, a declaration is a member: a method (a function), or a
// field, property, or event (a variable).
function RecordMember(tables: ISymbolTables, lines: string[], lineIndex: number, raw: string): void
{
  const ts = member.exec(raw);
  const csharp = csharpMember.exec(WithoutAttributes(raw));
  // The TypeScript rule treats a generic member's "<" as its delimiter, but on a C# member that
  // "<" belongs to the type; when both fit and only C# reaches the real delimiter, prefer C#.
  const match = csharp !== null && (ts === null || (ts[2] === "<" && csharp[2] !== "<")) ? csharp : ts;
  if (match !== null)
  {
    const info = { name: match[1], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) };
    if (match[2] === "(" || match[2] === "<" || match[2] === "=>")
    {
      tables.functions.push(info);
    }
    else
    {
      tables.variables.push(info);
    }
    return;
  }
  // A C# property or event written with its brace on the next line names itself on its own line.
  const bare = csharpBareName.exec(WithoutAttributes(lines[lineIndex]).trim());
  if (bare !== null && new RegExp("^(?:" + CSharpWords + ")$").test(bare[1]) === false && OpensBody(lines, lineIndex))
  {
    tables.variables.push({ name: bare[1], line: lineIndex + 1, code: SymbolBlock(lines, lineIndex) });
  }
}

// The functions, classes, interfaces, and variables a script declares, each with its source.
// A top-level declaration counts, and so does each member a class, struct, or interface body holds,
// so a codebase written as one class per file still lists its members. A C# namespace body holds
// types rather than members, so the types inside one are read as declarations.
export function SymbolsOf(text: string): { functions: ISymbolInfo[]; classes: ISymbolInfo[]; interfaces: ISymbolInfo[]; variables: ISymbolInfo[] }
{
  const lines = text.split("\n");
  const tables: ISymbolTables = { functions: [], classes: [], interfaces: [], variables: [] };
  const depthBefore = ComputeDepthBefore(lines);

  // The scopes we are inside, innermost last. A line at the innermost scope's own depth declares in
  // that scope: a member in a class body, a type in a namespace body.
  const scopes: IScope[] = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++)
  {
    const raw = lines[lineIndex];
    // First we forget any scope we have left. A lone "{" is the body opening, not a way out.
    while (scopes.length > 0 && depthBefore[lineIndex] < scopes[scopes.length - 1].depth && raw.trim() !== "{")
    {
      scopes.pop();
    }
    const innermost = scopes[scopes.length - 1];
    const declares = innermost === undefined
      ? (!/^\s/.test(raw) && raw !== "")
      : (innermost.members === false && depthBefore[lineIndex] === innermost.depth);
    if (declares)
    {
      RecordDeclaration(tables, scopes, lines, lineIndex, depthBefore[lineIndex]);
      continue;
    }
    if (innermost !== undefined && innermost.members && depthBefore[lineIndex] === innermost.depth)
    {
      RecordMember(tables, lines, lineIndex, raw);
    }
  }
  return tables;
}
