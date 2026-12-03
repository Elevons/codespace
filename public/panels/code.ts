/* ---------------------------------------------------------- html and code ---- */

// Escaping and the code view: the HTML escaper every panel builds with, and the coloured,
// line-numbered code a block or the chat shows. Kept apart from the outliner that used to hold them.

const HTML_ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes the characters that would otherwise break a panel's HTML. */
export function escapeHtml(text: string): string
{
  return String(text).replace(/[&<>"']/g, (c) => HTML_ENTITIES[c]);
}

// The words a language reserves, so the code panel can colour them.
const KEYWORDS = new Set(("const let var function class interface type enum import export from default return if else for while do " +
  "switch case break continue new await async yield this super extends implements public private protected readonly static " +
  "true false null undefined typeof instanceof in of try catch finally throw void as satisfies declare abstract").split(" "));

// Wraps the parts of one line a reader's eye looks for first: comments, strings, numbers, keywords.
function highlightLine(line: string, hashComments: boolean): string
{
  const pattern = hashComments
    ? /(\/\/[^\n]*|\/\*.*?\*\/|#[^\n]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b)/g
    : /(\/\/[^\n]*|\/\*.*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b)/g;
  let out = "", last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null)
  {
    out += escapeHtml(line.slice(last, match.index));
    const token = match[0];
    let cls = "";
    if (token.startsWith("//") || token.startsWith("/*") || (hashComments && token.startsWith("#"))) cls = "c";
    else if (/^["'`]/.test(token)) cls = "s";
    else if (/^\d/.test(token)) cls = "n";
    else if (KEYWORDS.has(token)) cls = "k";
    else if (/^[A-Z]/.test(token)) cls = "t";
    out += cls ? '<span class="' + cls + '">' + escapeHtml(token) + "</span>" : escapeHtml(token);
    last = match.index + token.length;
  }
  return out + escapeHtml(line.slice(last));
}

// A run of lines with a line-number gutter and coloured tokens, numbered from the line it
// starts on, so a block's fragment reads in the file's own numbering.
export function renderCode(code: string, name: string, first = 1): string
{
  const hashComments = /\.(py|sh|bash|zsh|ya?ml|rb|ex|exs|toml|ini|tf)$/i.test(name);
  const lines = code.split("\n");
  const gutter: string[] = [], body: string[] = [];
  lines.forEach((line, index) =>
  {
    gutter.push("<span>" + (index + first) + "</span>");
    body.push('<div class="code-line">' + (highlightLine(line, hashComments) || " ") + "</div>");
  });
  return '<div class="code-wrap"><pre class="code-gutter">' + gutter.join("\n") + '</pre><div class="code-body">' + body.join("") + "</div></div>";
}
