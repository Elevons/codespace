/* ---------------------------------------------------------- html and code ---- */

// Escaping and the code view: the HTML escaper every panel builds with, and the coloured,
// line-numbered code a block or the chat shows. Kept apart from the outliner that used to hold them.

const HTML_ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function EscapeHtml(text: string): string
{
  return String(text).replace(/[&<>"']/g, (character) => HTML_ENTITIES[character]);
}

// The words a language reserves, so the code panel can colour them.
const KEYWORDS = new Set(("const let var function class interface type enum import export from default return if else for while do " +
  "switch case break continue new await async yield this super extends implements public private protected readonly static " +
  "true false null undefined typeof instanceof in of try catch finally throw void as satisfies declare abstract").split(" "));

// Wraps the parts of one line a reader's eye looks for first: comments, strings, numbers, keywords.
function HighlightLine(line: string, hashComments: boolean): string
{
  const pattern = hashComments
    ? /(\/\/[^\n]*|\/\*.*?\*\/|#[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b)/g
    : /(\/\/[^\n]*|\/\*.*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b)/g;
  let output = "";
  let lastEnd = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null)
  {
    output += EscapeHtml(line.slice(lastEnd, match.index));
    const token = match[0];
    let tokenClass = "";
    if (token.startsWith("//") || token.startsWith("/*") || (hashComments && token.startsWith("#")))
    {
      tokenClass = "c";
    }
    else if (/^["'`]/.test(token))
    {
      tokenClass = "s";
    }
    else if (/^\d/.test(token))
    {
      tokenClass = "n";
    }
    else if (KEYWORDS.has(token))
    {
      tokenClass = "k";
    }
    else if (/^[A-Z]/.test(token))
    {
      tokenClass = "t";
    }
    output += tokenClass ? '<span class="' + tokenClass + '">' + EscapeHtml(token) + "</span>" : EscapeHtml(token);
    lastEnd = match.index + token.length;
  }
  return output + EscapeHtml(line.slice(lastEnd));
}

// A run of lines with a line-number gutter and coloured tokens, numbered from the line it
// starts on, so a block's fragment reads in the file's own numbering.
export function RenderCode(code: string, fileName: string, firstLineNumber = 1): string
{
  const hashComments = /\.(py|sh|bash|zsh|ya?ml|rb|ex|exs|toml|ini|tf)$/i.test(fileName);
  const lines = code.split("\n");
  const gutterLines: string[] = [];
  const bodyLines: string[] = [];
  for (const [index, line] of lines.entries())
  {
    gutterLines.push("<span>" + (index + firstLineNumber) + "</span>");
    bodyLines.push('<div class="code-line">' + (HighlightLine(line, hashComments) || " ") + "</div>");
  }
  return '<div class="code-wrap"><pre class="code-gutter">' + gutterLines.join("\n") + '</pre><div class="code-body">' + bodyLines.join("") + "</div></div>";
}
