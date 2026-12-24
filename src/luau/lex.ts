/**
 * Minimal Luau lexing helpers. We don't need a full parser: the auditor works on
 * text, but it must not be fooled by comments or by keywords inside strings.
 *
 * `clean`  – comments replaced by spaces (newlines kept, so line numbers match).
 * `masked` – `clean` with string-literal contents also replaced by spaces
 *            (quotes kept), used for block matching and keyword scanning.
 */
export interface LexResult {
  clean: string;
  masked: string;
}

function longBracketLevel(src: string, i: number): number {
  // src[i] === "[" ; returns level n for [==[ or -1 if not a long bracket
  let j = i + 1;
  let level = 0;
  while (src[j] === "=") {
    level++;
    j++;
  }
  return src[j] === "[" ? level : -1;
}

function blank(s: string): string {
  return s.replace(/[^\n]/g, " ");
}

type Lexed = LexResult;

/** Every check reads the same scripts: keep recent results. */
const cache = new Map<string, Lexed>();
let cachedChars = 0;

export function lex(src: string): Lexed {
  const hit = cache.get(src);
  if (hit) return hit;
  // Windows line endings: `.` and `$` in a RegExp treat \r as a line break of its own. A space keeps every offset.
  const out = lexSource(src.replace(/\r\n/g, " \n"));
  if (cachedChars + src.length > 40_000_000) {
    cache.clear();
    cachedChars = 0;
  }
  cache.set(src, out);
  cachedChars += src.length;
  return out;
}

function lexSource(src: string): Lexed {
  let clean = "";
  let masked = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    // comments
    if (c === "-" && src[i + 1] === "-") {
      if (src[i + 2] === "[") {
        const level = longBracketLevel(src, i + 2);
        if (level >= 0) {
          const close = "]" + "=".repeat(level) + "]";
          const end = src.indexOf(close, i + 2);
          const stop = end === -1 ? n : end + close.length;
          const text = blank(src.slice(i, stop));
          clean += text;
          masked += text;
          i = stop;
          continue;
        }
      }
      let end = src.indexOf("\n", i);
      if (end === -1) end = n;
      const text = blank(src.slice(i, end));
      clean += text;
      masked += text;
      i = end;
      continue;
    }
    // long strings
    if (c === "[") {
      const level = longBracketLevel(src, i);
      if (level >= 0) {
        const open = "[" + "=".repeat(level) + "[";
        const close = "]" + "=".repeat(level) + "]";
        const end = src.indexOf(close, i + open.length);
        const stop = end === -1 ? n : end + close.length;
        const text = src.slice(i, stop);
        clean += text;
        masked += open + blank(text.slice(open.length, text.length - close.length)) + close;
        i = stop;
        continue;
      }
    }
    // quoted strings (including backtick interpolation, treated as opaque)
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== "\n") {
        if (src[j] === "\\") j++;
        j++;
      }
      const stop = Math.min(j + 1, n);
      const text = src.slice(i, stop);
      clean += text;
      masked += c + blank(text.slice(1, text.length - 1)) + (text.length > 1 ? text[text.length - 1] : "");
      i = stop;
      continue;
    }
    clean += c;
    masked += c;
    i++;
  }
  return { clean, masked };
}

export function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}

const OPENERS = new Set(["function", "if", "do", "repeat"]);
const CLOSERS = new Set(["end", "until"]);

/**
 * Is the `if` at idx a Luau if-expression (`local x = if a then b else c`)? Those have no `end`.
 */
export function isIfExpression(masked: string, idx: number): boolean {
  let i = idx - 1;
  while (i >= 0 && /\s/.test(masked[i])) i--;
  if (i < 0) return false;
  if (/[=(,{[+\-*/%^<>~.#]/.test(masked[i])) return true;
  const word = /[A-Za-z_]\w*$/.exec(masked.slice(Math.max(0, i - 40), i + 1))?.[0];
  if (word === "return" || word === "and" || word === "or" || word === "not") return true;
  if (word !== "then" && word !== "else" && word !== "elseif") return false;
  // `if a then if b then 1 else 2 else 3`: an expression inside an expression, on the same line
  const line = masked.slice(masked.lastIndexOf("\n", idx - 1) + 1, idx);
  const outer = /\bif\b/.exec(line);
  return !!outer && isIfExpression(masked, idx - line.length + outer.index);
}

/**
 * Given masked source and the index of a `function` keyword, return the index
 * just after the matching `end` (or source length if unbalanced).
 */
export function matchBlockEnd(masked: string, start: number): number {
  const re = /[A-Za-z_][A-Za-z0-9_]*/g;
  re.lastIndex = start;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) {
    const prev = m.index > 0 ? masked[m.index - 1] : "";
    if (prev === "." || prev === ":") continue; // field / method names
    const w = m[0];
    if (w === "if" && m.index !== start && isIfExpression(masked, m.index)) continue;
    if (OPENERS.has(w)) depth++;
    else if (CLOSERS.has(w)) {
      depth--;
      if (depth === 0) return m.index + w.length;
    }
  }
  return masked.length;
}

/** Index of the `)` matching the `(` at `open`. */
export function matchParen(masked: string, open: number): number {
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return masked.length;
}

export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
