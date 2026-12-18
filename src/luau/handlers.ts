import { escapeRe, lex, lineOf, matchBlockEnd, matchParen } from "./lex.js";

export interface Param {
  name: string;
  annotation?: string;
}

export interface Handler {
  /** "Event" for OnServerEvent, "Function" for OnServerInvoke, "Unknown" if we fell back. */
  kind: "Event" | "Function" | "Unknown";
  /** Expression the handler is attached to, e.g. `Remotes.BuyItem`. */
  remoteExpr: string;
  params: Param[];
  /** Handler body with comments removed (strings intact). */
  body: string;
  /** Same body with string contents blanked. */
  maskedBody: string;
  /** 1-based line of the body start in the original code. */
  startLine: number;
}

export interface ExtractResult {
  handlers: Handler[];
  /** Whole file, comments removed. */
  clean: string;
  masked: string;
}

function splitParams(raw: string): Param[] {
  const out: Param[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of raw) {
    if ("({[<".includes(ch)) depth++;
    if (")}]>".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      out.push(parseParam(cur));
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(parseParam(cur));
  return out.filter((p) => p.name.length > 0);
}

function parseParam(s: string): Param {
  const t = s.trim();
  const idx = t.indexOf(":");
  if (idx === -1) return { name: t };
  return { name: t.slice(0, idx).trim(), annotation: t.slice(idx + 1).trim() };
}

interface FnInfo {
  params: Param[];
  bodyStart: number;
  bodyEnd: number;
}

/** Parse a `function (...) ... end` starting at the index of the `function` keyword. */
function readFunction(clean: string, masked: string, fnIdx: number): FnInfo | null {
  const open = masked.indexOf("(", fnIdx);
  if (open === -1) return null;
  const close = matchParen(masked, open);
  const end = matchBlockEnd(masked, fnIdx);
  const params = splitParams(clean.slice(open + 1, close));
  // body ends before the closing `end`
  return { params, bodyStart: close + 1, bodyEnd: Math.max(close + 1, end - 3) };
}

function findNamedFunction(clean: string, masked: string, name: string): FnInfo | null {
  const n = escapeRe(name);
  const patterns = [
    new RegExp(`(?:local\\s+)?function\\s+${n}\\s*\\(`),
    new RegExp(`(?:local\\s+)?${n}\\s*=\\s*function\\s*\\(`),
  ];
  for (const re of patterns) {
    const m = re.exec(masked);
    if (m) {
      const fnIdx = masked.indexOf("function", m.index);
      return readFunction(clean, masked, fnIdx);
    }
  }
  return null;
}

function mkHandler(
  kind: Handler["kind"],
  remoteExpr: string,
  fn: FnInfo,
  clean: string,
  masked: string,
): Handler {
  return {
    kind,
    remoteExpr,
    params: fn.params,
    body: clean.slice(fn.bodyStart, fn.bodyEnd),
    maskedBody: masked.slice(fn.bodyStart, fn.bodyEnd),
    startLine: lineOf(clean, fn.bodyStart),
  };
}

const EXPR = String.raw`([A-Za-z_][\w]*(?:\s*(?:\.[A-Za-z_]\w*|:WaitForChild\([^)]*\)|:FindFirstChild\([^)]*\)|\[[^\]]*\]))*)`;

/**
 * Find every server-side remote handler in a chunk of Luau source.
 * Recognises:
 *   X.OnServerEvent:Connect(function(...) ... end)
 *   X.OnServerEvent:Connect(namedFn)          (and :Once)
 *   X.OnServerInvoke = function(...) ... end
 *   X.OnServerInvoke = namedFn
 *   function X.OnServerInvoke(...) ... end
 * If nothing matches, the first function in the code (or the whole code) is
 * treated as the handler, so a bare handler function can be audited directly.
 */
export function extractHandlers(code: string): ExtractResult {
  const { clean, masked } = lex(code);
  const handlers: Handler[] = [];

  const connectRe = new RegExp(EXPR + String.raw`\s*\.\s*OnServerEvent\s*:\s*(?:Connect|Once|ConnectParallel)\s*\(\s*`, "g");
  let m: RegExpExecArray | null;
  while ((m = connectRe.exec(masked))) {
    const after = m.index + m[0].length;
    const expr = clean.slice(m.index, m.index + m[1].length).replace(/\s+/g, "");
    if (masked.startsWith("function", after)) {
      const fn = readFunction(clean, masked, after);
      if (fn) handlers.push(mkHandler("Event", expr, fn, clean, masked));
    } else {
      const nm = /^([A-Za-z_][\w.]*)/.exec(masked.slice(after));
      if (nm) {
        const fn = findNamedFunction(clean, masked, nm[1]);
        if (fn) handlers.push(mkHandler("Event", expr, fn, clean, masked));
      }
    }
  }

  const invokeRe = new RegExp(EXPR + String.raw`\s*\.\s*OnServerInvoke\s*=\s*`, "g");
  while ((m = invokeRe.exec(masked))) {
    const after = m.index + m[0].length;
    const expr = clean.slice(m.index, m.index + m[1].length).replace(/\s+/g, "");
    if (masked.startsWith("function", after)) {
      const fn = readFunction(clean, masked, after);
      if (fn) handlers.push(mkHandler("Function", expr, fn, clean, masked));
    } else {
      const nm = /^([A-Za-z_][\w.]*)/.exec(masked.slice(after));
      if (nm) {
        const fn = findNamedFunction(clean, masked, nm[1]);
        if (fn) handlers.push(mkHandler("Function", expr, fn, clean, masked));
      }
    }
  }

  const fnInvokeRe = new RegExp(String.raw`function\s+` + EXPR + String.raw`\.OnServerInvoke\s*\(`, "g");
  while ((m = fnInvokeRe.exec(masked))) {
    const fn = readFunction(clean, masked, m.index);
    if (fn) handlers.push(mkHandler("Function", m[1], fn, clean, masked));
  }

  if (handlers.length === 0) {
    const fnIdx = /\bfunction\b/.exec(masked);
    if (fnIdx) {
      const fn = readFunction(clean, masked, fnIdx.index);
      if (fn) handlers.push(mkHandler("Unknown", "", fn, clean, masked));
    } else {
      handlers.push({ kind: "Unknown", remoteExpr: "", params: [], body: clean, maskedBody: masked, startLine: 1 });
    }
  }
  return { handlers, clean, masked };
}

/**
 * Pick the handlers that belong to `remoteName`. A handler matches when its
 * remote expression ends with the name, or when the variable it uses was
 * defined from an expression that mentions the name (e.g.
 * `local buy = Remotes:WaitForChild("BuyItem")`). Falls back to all handlers.
 */
export function selectHandlers(res: ExtractResult, remoteName?: string): Handler[] {
  if (!remoteName || res.handlers.length <= 1) return res.handlers;
  const short = remoteName.split(".").pop() ?? remoteName;
  const nameRe = new RegExp(`["'.]${escapeRe(short)}(?![\\w])`);
  const picked = res.handlers.filter((h) => {
    if (!h.remoteExpr) return false;
    if (nameRe.test("." + h.remoteExpr) || h.remoteExpr === short) return true;
    const root = h.remoteExpr.split(/[.:[]/)[0];
    const def = new RegExp(`local\\s+${escapeRe(root)}\\s*(?::[^=]+)?=\\s*([^\\n]+)`).exec(res.clean);
    return def ? nameRe.test(def[1]) : false;
  });
  return picked.length ? picked : res.handlers;
}
