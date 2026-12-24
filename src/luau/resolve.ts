import { escapeRe, lex, lineOf, matchBlockEnd, matchParen } from "./lex.js";

export interface Param {
  name: string;
  annotation?: string;
}

export interface ModuleSource {
  file: string;
  code: string;
}

export interface FnInfo {
  /** Name as written in the definition, e.g. `Shop.buy`, `Shop:buy`, `buy`. */
  name: string;
  params: Param[];
  fnStart: number;
  paramsOpen: number;
  paramsClose: number;
  bodyStart: number;
  bodyEnd: number;
  /** `function X:m(...)` definitions get an implicit `self`. */
  method: boolean;
}

/** One lexed file with an index of the functions it defines. */
export interface SourceUnit {
  file?: string;
  clean: string;
  masked: string;
  defs: FnInfo[];
}

export interface Located {
  fn: FnInfo;
  unit: SourceUnit;
}

export function splitParams(raw: string): Param[] {
  const out: Param[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if ("({[<".includes(ch)) depth++;
    if (")}]>".includes(ch) && !(ch === ">" && raw[i - 1] === "-")) depth--;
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

/** Parse a `function (...) ... end` starting at the index of the `function` keyword. */
export function readFunction(clean: string, masked: string, fnIdx: number, method = false, name = ""): FnInfo | null {
  const open = masked.indexOf("(", fnIdx);
  if (open === -1) return null;
  const close = matchParen(masked, open);
  const end = matchBlockEnd(masked, fnIdx);
  const params = splitParams(clean.slice(open + 1, close));
  // body ends before the closing `end`
  return { name, params, fnStart: fnIdx, paramsOpen: open, paramsClose: close, bodyStart: close + 1, bodyEnd: Math.max(close + 1, end - 3), method };
}

const DEF_RE = /\bfunction\s+([A-Za-z_][\w.]*(?::[A-Za-z_]\w*)?)\s*\(|(?<![\w.:])([A-Za-z_][\w.]*)\s*(?::[^=\n]{1,120})?=\s*function\s*\(/g;

export function makeUnit(code: string, file?: string): SourceUnit {
  const { clean, masked } = lex(code);
  let defs: FnInfo[] | undefined;
  return {
    file, clean, masked,
    get defs() {
      if (!defs) {
        defs = [];
        for (const m of masked.matchAll(DEF_RE)) {
          const name = (m[1] ?? m[2]).replace(/\s+/g, "");
          const fnIdx = m[1] ? m.index! : m.index! + m[0].lastIndexOf("function");
          const fn = readFunction(clean, masked, fnIdx, name.includes(":"), name);
          if (fn) defs.push(fn);
        }
      }
      return defs;
    },
  };
}

// the same module objects are passed for every script in a scan: lex each file once
const unitCache = new WeakMap<ModuleSource, SourceUnit>();
export function unitOf(mod: ModuleSource): SourceUnit {
  let u = unitCache.get(mod);
  if (!u) {
    u = makeUnit(mod.code, mod.file);
    unitCache.set(mod, u);
  }
  return u;
}

/** `ServerScriptService.Services.Shop` / `src/server/Shop/init.luau` -> `Shop`. */
export function moduleName(file: string): string {
  const segs = file.replace(/\\/g, "/").replace(/\.luau?$/i, "").replace(/\.(server|client)$/i, "").split(/[./]/).filter(Boolean);
  const last = segs.pop() ?? file;
  return last === "init" ? segs.pop() ?? last : last;
}

export const leafName = (name: string) => name.split(/[.:]/).pop() ?? name;
const leafOf = leafName;

/** Name of the module a local refers to: `local Shop = require(script.Parent.ShopService)` -> `ShopService`. */
export function requireTarget(clean: string, local: string): string | undefined {
  const re = new RegExp(`(?<![\\w.])${escapeRe(local)}\\s*(?::[^=\\n]+)?=\\s*([^\\n]+)`, "g");
  for (const m of clean.matchAll(re)) {
    const rhs = m[1];
    if (!/\brequire\s*\(|GetService\s*\(|GetController\s*\(|\bimport\s*\(|\bshared\s*[(.]/i.test(rhs)) continue;
    const str = [...rhs.matchAll(/["']([\w./ -]+)["']/g)].pop();
    if (str && !/["'][^"']*["'][^"']*\)\s*[.:]\s*[A-Za-z_]\w*\s*\)?\s*$/.test(rhs)) return str[1].split(/[./]/).pop();
    const id = /([A-Za-z_]\w*)\s*\)*\s*(?:::.*)?;?\s*$/.exec(rhs);
    if (id) return id[1];
  }
  return undefined;
}

/** Finds function definitions by the name code uses for them, in this file and in the other modules. */
export class Resolver {
  private byModule?: Map<string, SourceUnit[]>;
  constructor(
    readonly unit: SourceUnit,
    private modules: ModuleSource[] = [],
  ) {}

  private named(name: string): SourceUnit[] {
    if (!this.byModule) {
      this.byModule = new Map();
      for (const m of this.modules) {
        const k = moduleName(m.file);
        const list = this.byModule.get(k);
        if (list) list.push(unitOf(m));
        else this.byModule.set(k, [unitOf(m)]);
      }
    }
    return this.byModule.get(name) ?? [];
  }

  /**
   * Strict lookup: only when the code says which module the function lives in (same file, `self`,
   * a require()d local, or a module with that name). Used to follow values into other functions.
   */
  resolve(name: string, from: SourceUnit = this.unit): Located | null {
    const leaf = leafOf(name);
    const exact = from.defs.find((d) => d.name === name) ?? from.defs.find((d) => d.name.replace(":", ".") === name.replace(":", "."));
    if (exact) return { fn: exact, unit: from };
    if (!/[.:]/.test(name)) return null;
    const segs = name.split(/[.:]/).slice(0, -1);
    const root = segs[segs.length - 1];
    if (segs.length === 1 && root === "self") {
      const named = from.defs.filter((d) => /[.:]/.test(d.name) && leafOf(d.name) === leaf);
      // `function Shop:grant` over `Something.grant = function`
      const own = named.length > 1 ? named.filter((d) => d.method) : named;
      return own.length === 1 ? { fn: own[0], unit: from } : null;
    }
    const target = requireTarget(from.clean, segs.length === 1 ? segs[0] : segs.join("."));
    for (const n of [target, root]) {
      if (!n) continue;
      const hits = this.named(n)
        .filter((u) => u !== from)
        .flatMap((u) => u.defs.filter((d) => leafOf(d.name) === leaf && (/[.:]/.test(d.name) || new RegExp(`\\b${escapeRe(leaf)}\\s*=\\s*(?:function\\b|${escapeRe(leaf)}\\b)`).test(u.masked))).map((fn) => ({ fn, unit: u })));
      if (hits.length) return hits[0];
    }
    return null;
  }

  /** Loose lookup for functions that are connected by name: falls back to any definition with that last name. */
  find(name: string): Located | null {
    const strict = this.resolve(name);
    if (strict) return strict;
    // a bare local name has to be defined in this file
    if (!/[.:]/.test(name)) return null;
    const leaf = leafOf(name);
    const loose = (u: SourceUnit) => u.defs.find((d) => leafOf(d.name) === leaf);
    const here = loose(this.unit);
    if (here) return { fn: here, unit: this.unit };
    for (const mod of this.modules) {
      const unit = unitOf(mod);
      const fn = loose(unit);
      if (fn) return { fn, unit };
    }
    return null;
  }

  /** All units this resolver can see, this file first. */
  units(): SourceUnit[] {
    return [this.unit, ...this.modules.map(unitOf)];
  }
}

/** Top-level comma-separated argument ranges of masked[from, to). */
export function splitArgs(masked: string, from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  let depth = 0;
  let start = from;
  for (let i = from; i < to; i++) {
    const ch = masked[i];
    if (ch === "(" || ch === "{" || ch === "[") depth++;
    else if (ch === ")" || ch === "}" || ch === "]") depth--;
    else if (ch === "," && depth === 0) {
      out.push([start, i]);
      start = i + 1;
    }
  }
  if (masked.slice(start, to).trim()) out.push([start, to]);
  return out;
}

export interface Call {
  /** Callee as written, whitespace removed: `Shop.buy`, `self:grant`, `give`. */
  name: string;
  args: string[];
  index: number;
}

const NOT_CALLS = new Set(["function", "if", "elseif", "while", "until", "and", "or", "not", "return", "in", "for", "then", "do", "else", "require", "typeof", "type", "tostring", "tonumber", "pairs", "ipairs"]);

/** Every call in a masked body. `pcall(fn, a, b)` and `task.spawn(fn, a, b)` are reported as calls of `fn`. */
export function callsIn(masked: string): Call[] {
  const out: Call[] = [];
  for (const m of masked.matchAll(/(?<![\w.:])([A-Za-z_][\w.]*(?:\s*:\s*[A-Za-z_]\w*)?)\s*\(/g)) {
    const name = m[1].replace(/\s+/g, "");
    if (NOT_CALLS.has(name)) continue;
    if (/\bfunction\s+$/.test(masked.slice(Math.max(0, m.index! - 12), m.index!))) continue;
    const open = m.index! + m[0].length - 1;
    const args = splitArgs(masked, open + 1, matchParen(masked, open)).map(([a, b]) => masked.slice(a, b).trim());
    if (/^(?:x?pcall|task\.(?:spawn|defer)|spawn|coroutine\.wrap)$/.test(name) && /^[A-Za-z_][\w.]*$/.test(args[0] ?? "")) {
      let rest = args.slice(name === "xpcall" ? 2 : 1);
      let fn = args[0];
      // pcall(Shop.buy, Shop, player, id): the module itself is passed as self
      if (fn.includes(".") && rest[0] === fn.slice(0, fn.lastIndexOf("."))) {
        rest = rest.slice(1);
        fn = fn.replace(/\.([^.]*)$/, ":$1");
      }
      out.push({ name: fn, args: rest, index: m.index! });
    } else out.push({ name, args, index: m.index! });
  }
  return out;
}

/** Match call arguments to the callee's parameters, allowing for `:` calls and explicit `self`. */
export function bindArgs(call: Call, fn: FnInfo): { param: Param; arg: string }[] {
  let args = call.args;
  let params = fn.params;
  const colon = call.name.includes(":");
  if (fn.method && !colon) args = args.slice(1);
  else if (!fn.method && colon && params[0] && /^_?self$|^_$/.test(params[0].name)) params = params.slice(1);
  const out: { param: Param; arg: string }[] = [];
  for (let i = 0; i < Math.min(args.length, params.length); i++) {
    if (params[i].name === "..." || args[i] === "...") break;
    out.push({ param: params[i], arg: args[i] });
  }
  return out;
}

export function bodyOf(loc: Located): { clean: string; masked: string; startLine: number } {
  const { fn, unit } = loc;
  return { clean: unit.clean.slice(fn.bodyStart, fn.bodyEnd), masked: unit.masked.slice(fn.bodyStart, fn.bodyEnd), startLine: lineOf(unit.clean, fn.bodyStart) };
}
