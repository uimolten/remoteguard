import { escapeRe, lineOf, matchParen } from "./lex.js";
import { type FnInfo, leafName, type Located, makeUnit, type ModuleSource, type Param, readFunction, Resolver, type SourceUnit, splitArgs, unitOf } from "./resolve.js";

export type { ModuleSource, Param } from "./resolve.js";

export interface Handler {
  /**
   * "Event" for OnServerEvent-style handlers, "Function" for OnServerInvoke-style ones,
   * "Receipt" for MarketplaceService.ProcessReceipt, "Unknown" if we fell back to the first function.
   */
  kind: "Event" | "Function" | "Receipt" | "Unknown";
  /** Expression the handler is attached to, e.g. `Remotes.BuyItem`, or the string name a wrapper uses. */
  remoteExpr: string;
  params: Param[];
  /** Handler body with comments removed (strings intact). */
  body: string;
  /** Same body with string contents blanked. */
  maskedBody: string;
  /** 1-based line of the body start in the source the body came from. */
  startLine: number;
  /** How the handler was wired up. */
  via: "remote" | "wrapper" | "knit" | "bytenet" | "receipt" | "fallback";
  /**
   * The source file the body came from, when it was found in a different file
   * (a ModuleScript) than the one that connects it. Undefined means "this code".
   */
  file?: string;
  /** Offsets in the source the body came from (only when `file` is undefined they are offsets in `code`). */
  fnStart: number;
  paramsOpen: number;
  paramsClose: number;
  bodyStart: number;
  bodyEnd: number;
  /** Offset of the statement that connects the handler (for inserting declarations above it). */
  wireStart: number;
  /** The lexed file the body is in. */
  unit: SourceUnit;
  /** Body of the project's own wrapper this handler was registered through (it may rate-limit or validate). */
  wrapperBody?: string;
  /** Receipts: the registration itself filters by product id (BindReceiptHandler with a filter). */
  productChecked?: boolean;
  /** True when the params list was reordered (ByteNet passes data first, player second). */
  reordered?: boolean;
}

export interface ExtractResult {
  handlers: Handler[];
  /** Whole file, comments removed. */
  clean: string;
  masked: string;
  /** Looks up functions by name, here and in the other modules. */
  resolver: Resolver;
}

export interface ExtractOptions {
  /** Other files (usually ModuleScripts) to search for handler functions this code connects by name. */
  modules?: ModuleSource[];
  /** Do not fall back to the first function when no handler is found (used by the folder scanner). */
  noFallback?: boolean;
}

const PLAYERISH = /^(player|plr|p|client|sender|who|user|caller|plyr|ply|requester|source|firer|pl|speaker|_player|_plr|_)$|player|plr/i;

function mkHandler(
  kind: Handler["kind"],
  remoteExpr: string,
  loc: Located,
  via: Handler["via"],
  wireStart: number,
  params?: Param[],
  reordered = false,
): Handler {
  const { fn, unit } = loc;
  const { clean, masked, file } = unit;
  return {
    kind,
    remoteExpr,
    params: params ?? fn.params,
    body: clean.slice(fn.bodyStart, fn.bodyEnd),
    maskedBody: masked.slice(fn.bodyStart, fn.bodyEnd),
    startLine: lineOf(clean, fn.bodyStart),
    via,
    file,
    fnStart: fn.fnStart,
    paramsOpen: fn.paramsOpen,
    paramsClose: fn.paramsClose,
    bodyStart: fn.bodyStart,
    bodyEnd: fn.bodyEnd,
    wireStart,
    unit,
    reordered,
  };
}

/**
 * A handler whose whole body is `Module.fn(player, ...)` / `self:fn(player, ...)` /
 * `return Module:fn(player, ...)` just forwards to another function: audit that one.
 */
function followForwarder(h: Handler, resolver: Resolver): Handler {
  const m = /^\s*(?:return\s+)?([A-Za-z_][\w.]*)([.:])([A-Za-z_]\w*)\s*\(([^()]*)\)\s*;?\s*$/.exec(h.maskedBody);
  if (!m) return h;
  const callArgs = m[4].split(",").map((s) => s.trim()).filter(Boolean);
  const names = h.params.map((p) => p.name);
  if (!callArgs.length || callArgs.some((a, i) => a !== names[i])) return h;
  const target = resolver.find(`${m[1]}${m[2]}${m[3]}`) ?? resolver.find(`${m[1]}.${m[3]}`);
  if (!target) return h;
  const params = target.fn.params;
  if (params.length < callArgs.length) return h;
  // keep the caller's parameter names for anything the callee does not name
  return { ...mkHandler(h.kind, h.remoteExpr, target, h.via, h.wireStart), params, wrapperBody: h.wrapperBody };
}

// A remote expression: a name (or a cast in parentheses) followed by fields, indexes and calls such as
// :WaitForChild("X"), Remotes.event("X"), Net.get("X")
const EXPR = String.raw`((?:(?<![\w.:])[A-Za-z_]\w*(?:\s*\([^()]*\))?|\((?:[^()\n]|\([^()\n]*\))*\))(?:\s*(?:[.:]\s*[A-Za-z_]\w*(?:\s*\([^()]*\))?|\[[^\]]*\]))*?)`;

/**
 * A project's own "connect a remote" function: it takes a callback and runs it from OnServerEvent/OnServerInvoke, e.g.
 *   function Net.onServer(name, handler) Net.get(name).OnServerEvent:Connect(function(player, ...) handler(player, ...) end) end
 */
interface Dispatcher {
  leaf: string;
  fn: FnInfo;
  unit: SourceUnit;
  /** Position of the callback parameter (after self). */
  cb: number;
  /** The parameter is a table of callbacks keyed by remote name. */
  table: boolean;
  kind: "Event" | "Function";
}

const dispatcherCache = new WeakMap<SourceUnit, Dispatcher[]>();

function dispatchersOf(unit: SourceUnit): Dispatcher[] {
  const cached = dispatcherCache.get(unit);
  if (cached) return cached;
  const out: Dispatcher[] = [];
  if (/OnServerEvent|OnServerInvoke/.test(unit.masked)) {
    for (const fn of unit.defs) {
      const body = unit.masked.slice(fn.bodyStart, fn.bodyEnd);
      if (!/\.\s*OnServerEvent\s*:|\.\s*OnServerInvoke\s*=/.test(body)) continue;
      fn.params.forEach((p, i) => {
        if (p.name === "..." || PLAYERISH.test(p.name) && !/^(p|source)$/i.test(p.name)) return;
        const n = escapeRe(p.name);
        const called = (id: string) =>
          new RegExp(`OnServerEvent\\s*:\\s*(?:Connect|Once|ConnectParallel)\\s*\\(\\s*${id}\\s*\\)|OnServerInvoke\\s*=\\s*${id}(?![\\w.(])`).test(body) ||
          [...body.matchAll(new RegExp(`(?<![\\w.:])${id}\\s*\\(\\s*([A-Za-z_]\\w*)|\\bpcall\\s*\\(\\s*${id}\\s*,\\s*([A-Za-z_]\\w*)`, "g"))].some((m) => PLAYERISH.test(m[1] ?? m[2]));
        const kind = /\.\s*OnServerEvent\s*:/.test(body) ? "Event" as const : "Function" as const;
        const base = { leaf: leafName(fn.name), fn, unit, cb: i, kind };
        if (called(n)) out.push({ ...base, table: false });
        else {
          const entry = new RegExp(`local\\s+([A-Za-z_]\\w*)\\s*=\\s*${n}\\s*[[.]`).exec(body)?.[1] ?? new RegExp(`for\\s+\\w+\\s*,\\s*([A-Za-z_]\\w*)\\s+in\\s+(?:i?pairs\\s*\\(\\s*)?${n}\\b`).exec(body)?.[1];
          if (entry && called(escapeRe(entry))) out.push({ ...base, table: true });
        }
      });
    }
  }
  dispatcherCache.set(unit, out);
  return out;
}

function lineStartOf(text: string, idx: number): number {
  const nl = text.lastIndexOf("\n", idx - 1);
  return nl + 1;
}

/**
 * Find every server-side remote handler in a chunk of Luau source.
 * Recognises:
 *   X.OnServerEvent:Connect(function(...) ... end)        (RemoteEvent and UnreliableRemoteEvent; also :Once, :ConnectParallel)
 *   X.OnServerEvent:Connect(namedFn | Module.fn)          (named functions, also from other ModuleScripts via opts.modules)
 *   X.OnServerInvoke = function(...) ... end | namedFn
 *   function X.OnServerInvoke(...) ... end
 *   function Service.Client:Method(player, ...) ... end   (Knit service client methods)
 *   Service.Client.Signal:Connect(function(player, ...))  (Knit client signals)
 *   Net:On("Name", function(player, ...))                 (string-named wrappers: On/Connect/Listen/Bind/Handle/SetCallback/...)
 *   packet.listen(function(data, player))                 (ByteNet-style: data first, player second)
 *   MarketplaceService.ProcessReceipt = function(receiptInfo) ... end
 *   MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, function(receiptInfo) ... end, filter)
 * A handler whose body only forwards to `Module.fn(player, ...)` is replaced by that function.
 * If nothing matches, the first function in the code (or the whole code) is treated as the
 * handler, so a bare handler function can be audited directly (unless opts.noFallback).
 */
export function extractHandlers(code: string, opts: ExtractOptions = {}): ExtractResult {
  const unit = makeUnit(code);
  const { clean, masked } = unit;
  const resolver = new Resolver(unit, opts.modules);
  const handlers: Handler[] = [];
  const here = (fn: FnInfo): Located => ({ fn, unit });
  const seen = new Set<string>();
  const ownDispatchers = dispatchersOf(unit);
  const push = (h: Handler) => {
    // inside the project's own wrapper: the functions registered through it are audited instead
    if (!h.file && ownDispatchers.some((d) => h.fnStart > d.fn.bodyStart && h.fnStart < d.fn.bodyEnd)) return;
    const key = `${h.file ?? ""}:${h.bodyStart}:${remoteLeaf(h.remoteExpr)}`;
    if (seen.has(key)) return;
    seen.add(key);
    handlers.push(followForwarder(h, resolver));
  };
  const exprAt = (idx: number, len: number) =>
    clean.slice(idx, idx + len).replace(/\s+/g, "").replace(/^\((.*?)::[^()]*\)/, "$1");

  /** Function literal or named function right after `after`. */
  const fnAfter = (after: number): Located | null => {
    if (masked.startsWith("function", after)) {
      const fn = readFunction(clean, masked, after);
      return fn ? here(fn) : null;
    }
    const nm = /^([A-Za-z_][\w.:]*)/.exec(masked.slice(after));
    return nm ? resolver.find(nm[1]) : null;
  };

  let m: RegExpExecArray | null;

  // ---- the project's own wrappers: Net.onServer("Buy", function(player, ...) ... end) ----
  const dispatchers = resolver.units().flatMap(dispatchersOf);
  if (dispatchers.length) {
    const leaves = [...new Set(dispatchers.map((d) => escapeRe(d.leaf)))].join("|");
    const callRe = new RegExp(String.raw`(?<![\w.:])((?:[A-Za-z_][\w.]*\s*[.:]\s*)?(?:${leaves}))\s*\(`, "g");
    while ((m = callRe.exec(masked))) {
      if (/\bfunction\s+$/.test(masked.slice(Math.max(0, m.index - 12), m.index))) continue;
      const callee = resolver.resolve(m[1].replace(/\s+/g, ""));
      const d = callee && dispatchers.find((x) => x.fn === callee.fn);
      if (!d) continue;
      const open = m.index + m[0].length - 1;
      const args = splitArgs(masked, open + 1, matchParen(masked, open));
      const arg = args[d.cb];
      if (!arg) continue;
      const at = arg[0] + /^\s*/.exec(masked.slice(arg[0], arg[1]))![0].length;
      const wrapperBody = d.unit.clean.slice(d.fn.bodyStart, d.fn.bodyEnd);
      const add = (loc: Located | null, name: string, wire: number) => {
        if (loc) push({ ...mkHandler(d.kind, name, loc, "wrapper", lineStartOf(masked, wire)), wrapperBody });
      };
      if (!d.table) {
        const str = args.slice(0, d.cb).map(([a, b]) => /^\s*["']([^"']+)["']\s*$/.exec(clean.slice(a, b))?.[1]).find(Boolean);
        const first = args[0] && d.cb > 0 ? clean.slice(args[0][0], args[0][1]).replace(/\s+/g, "") : "";
        add(fnAfter(at), str ?? (first || d.leaf), m.index);
      } else if (masked[at] === "{") {
        const fields = splitArgs(masked, at + 1, arg[0] + masked.slice(arg[0], arg[1]).lastIndexOf("}"));
        for (const [a, b] of fields) {
          const f = /^\s*(?:([A-Za-z_]\w*)|\[\s*["']([^"']+)["']\s*\])\s*=\s*/.exec(clean.slice(a, b));
          if (f) add(fnAfter(a + f[0].length), f[1] ?? f[2], a + f[0].length);
        }
      }
    }
  }

  // ---- X.OnServerEvent:Connect(...) ----
  const connectRe = new RegExp(EXPR + String.raw`\s*\.\s*OnServerEvent\s*:\s*(?:Connect|Once|ConnectParallel)\s*\(\s*`, "g");
  while ((m = connectRe.exec(masked))) {
    const loc = fnAfter(m.index + m[0].length);
    if (loc) push(mkHandler("Event", exprAt(m.index, m[1].length), loc, "remote", lineStartOf(masked, m.index)));
  }

  // ---- X.OnServerInvoke = ... ----
  const invokeRe = new RegExp(EXPR + String.raw`\s*\.\s*OnServerInvoke\s*=\s*`, "g");
  while ((m = invokeRe.exec(masked))) {
    const loc = fnAfter(m.index + m[0].length);
    if (loc) push(mkHandler("Function", exprAt(m.index, m[1].length), loc, "remote", lineStartOf(masked, m.index)));
  }

  const fnInvokeRe = new RegExp(String.raw`function\s+` + EXPR + String.raw`\.OnServerInvoke\s*\(`, "g");
  while ((m = fnInvokeRe.exec(masked))) {
    const fn = readFunction(clean, masked, m.index);
    if (fn) push(mkHandler("Function", m[1], here(fn), "remote", lineStartOf(masked, m.index)));
  }

  // ---- Knit: function Service.Client:Method(player, ...) ----
  const knitMethodRe = /function\s+([A-Za-z_]\w*)\.Client\s*:\s*([A-Za-z_]\w*)\s*\(/g;
  while ((m = knitMethodRe.exec(masked))) {
    const fn = readFunction(clean, masked, m.index, true);
    if (fn && fn.params[0] && PLAYERISH.test(fn.params[0].name)) {
      push(mkHandler("Function", `${m[1]}.Client.${m[2]}`, here(fn), "knit", lineStartOf(masked, m.index)));
    }
  }
  // Knit: Service.Client.Method = function(self, player, ...)
  const knitAssignRe = /([A-Za-z_]\w*)\.Client\.([A-Za-z_]\w*)\s*=\s*function\s*\(/g;
  while ((m = knitAssignRe.exec(masked))) {
    const fnIdx = masked.indexOf("function", m.index + m[1].length);
    const fn = readFunction(clean, masked, fnIdx);
    if (fn && fn.params[0]?.name === "self" && fn.params[1] && PLAYERISH.test(fn.params[1].name)) {
      push(mkHandler("Function", `${m[1]}.Client.${m[2]}`, here(fn), "knit", lineStartOf(masked, m.index), fn.params.slice(1)));
    }
  }
  // Knit: self.Client.Signal:Connect(function(player, ...)) / Service.Client.Signal:Connect(...)
  const knitSignalRe = /([A-Za-z_]\w*)\.Client\.([A-Za-z_]\w*)\s*:\s*Connect\s*\(\s*/g;
  while ((m = knitSignalRe.exec(masked))) {
    const loc = fnAfter(m.index + m[0].length);
    if (loc && loc.fn.params[0] && PLAYERISH.test(loc.fn.params[0].name)) {
      push(mkHandler("Event", `${m[1]}.Client.${m[2]}`, loc, "knit", lineStartOf(masked, m.index)));
    }
  }

  // ---- string-named wrappers: Net:On("Name", function(player, ...)) ----
  const wrapperRe = new RegExp(
    String.raw`([A-Za-z_][\w.]*(?:\s*\([^()]*\))?)\s*[.:]\s*(On|on|Connect|connect|Listen|listen|Bind|bind|Handle|handle|OnEvent|onEvent|OnInvoke|onInvoke|OnServerEvent|OnServerInvoke|OnFunction|SetCallback|setCallback|SetHandler|BindEvent|BindFunction|Hook|Fn|Event|Function|Register|register)\s*\(\s*["']([A-Za-z_][\w.]*)["']\s*,\s*`,
    "g",
  );
  // string names are blanked in `masked`, so these two run on `clean` (same offsets)
  while ((m = wrapperRe.exec(clean))) {
    const nameAt = clean.indexOf(m[3], m.index + m[1].length);
    const name = clean.slice(nameAt, nameAt + m[3].length);
    const loc = fnAfter(m.index + m[0].length);
    if (!loc || !loc.fn.params[0] || !PLAYERISH.test(loc.fn.params[0].name)) continue;
    const kind = /Invoke|Function|Callback|Handler|Fn/.test(m[2]) ? "Function" : "Event";
    push(mkHandler(kind, name, loc, "wrapper", lineStartOf(masked, m.index)));
  }
  // remotes created by a wrapper with a string name and connected with a method call:
  //   Net:RemoteEvent("BuyItem"):Connect(function(player, ...)) / Net.Server:Get("X"):Connect(...)
  const createdRe = /[.:]\s*(?:RemoteEvent|RemoteFunction|UnreliableRemoteEvent|Get|Event|Function|Remote|Ref)\s*\(\s*["']([A-Za-z_][\w.]*)["']\s*\)\s*[.:]\s*(Connect|On|Listen|SetCallback|OnServerEvent:Connect|OnServerInvoke)\s*\(\s*/g;
  while ((m = createdRe.exec(clean))) {
    const nameAt = m.index + m[0].search(/["']/) + 1;
    const name = clean.slice(nameAt, nameAt + m[1].length);
    const loc = fnAfter(m.index + m[0].length);
    if (!loc || !loc.fn.params[0] || !PLAYERISH.test(loc.fn.params[0].name)) continue;
    push(mkHandler(/Callback|Invoke/.test(m[2]) ? "Function" : "Event", name, loc, "wrapper", lineStartOf(masked, m.index)));
  }

  // ---- ByteNet-style: packets.buyItem.listen(function(data, player)) ----
  const listenRe = new RegExp(EXPR + String.raw`\s*[.:]\s*listen\s*\(\s*`, "g");
  while ((m = listenRe.exec(masked))) {
    const loc = fnAfter(m.index + m[0].length);
    if (!loc) continue;
    const ps = loc.fn.params;
    if (ps.length >= 2 && PLAYERISH.test(ps[1].name) && !PLAYERISH.test(ps[0].name)) {
      push(mkHandler("Event", exprAt(m.index, m[1].length), loc, "bytenet", lineStartOf(masked, m.index), [ps[1], ps[0], ...ps.slice(2)], true));
    }
  }

  // ---- MarketplaceService.ProcessReceipt ----
  const receiptRe = /([A-Za-z_][\w]*(?:\s*\.\s*[A-Za-z_]\w*)*|game\s*:\s*GetService\s*\(\s*["']MarketplaceService["']\s*\))\s*\.\s*ProcessReceipt\s*=\s*/g;
  while ((m = receiptRe.exec(masked))) {
    const loc = fnAfter(m.index + m[0].length);
    if (loc) push(mkHandler("Receipt", "ProcessReceipt", loc, "receipt", lineStartOf(masked, m.index)));
  }
  // MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, handler, filter?)
  const bindRe = /:\s*BindReceiptHandler\s*\(/g;
  while ((m = bindRe.exec(masked))) {
    const open = m.index + m[0].length - 1;
    const args = splitArgs(masked, open + 1, matchParen(masked, open));
    // Robux transfer receipts have no product
    if (!args[1] || /RobuxTransfer/.test(masked.slice(...args[0]))) continue;
    const loc = fnAfter(args[1][0] + /^\s*/.exec(masked.slice(...args[1]))![0].length);
    // a filter with one product id is the product check
    const filter = args[2] ? masked.slice(...args[2]).trim() : "";
    if (loc) push({ ...mkHandler("Receipt", "BindReceiptHandler", loc, "receipt", lineStartOf(masked, m.index)), productChecked: /^\{\s*[\w.]+\s*,?\s*\}$/.test(filter) });
  }
  const fnReceiptRe = /function\s+[A-Za-z_][\w.]*\.ProcessReceipt\s*\(/g;
  while ((m = fnReceiptRe.exec(masked))) {
    const fn = readFunction(clean, masked, m.index);
    if (fn) push(mkHandler("Receipt", "ProcessReceipt", here(fn), "receipt", lineStartOf(masked, m.index)));
  }

  handlers.sort((a, b) => (a.file ?? "").localeCompare(b.file ?? "") || a.wireStart - b.wireStart);

  if (handlers.length === 0 && !opts.noFallback) {
    const fnIdx = /\bfunction\b/.exec(masked);
    const fn = fnIdx ? readFunction(clean, masked, fnIdx.index) : null;
    if (fn) handlers.push(mkHandler("Unknown", "", here(fn), "fallback", lineStartOf(masked, fn.fnStart)));
    else
      handlers.push({
        kind: "Unknown", remoteExpr: "", params: [], body: clean, maskedBody: masked, startLine: 1, via: "fallback",
        fnStart: 0, paramsOpen: -1, paramsClose: -1, bodyStart: 0, bodyEnd: clean.length, wireStart: 0, unit,
      });
  }
  return { handlers, clean, masked, resolver };
}

/** Last name segment of a remote expression: `Remotes:WaitForChild("Buy")` -> `Buy`, `Shop.Client.Buy` -> `Buy`. */
export function remoteLeaf(expr: string): string {
  // the last call's first string: Net.get("Buy"), Remotes:WaitForChild("Buy", 10)
  const str = /["']([^"']+)["']\]?\s*(?:\)|,[^()"']*\))?\s*$/.exec(expr);
  if (str) return str[1];
  return expr.split(/[.:[\]]/).filter(Boolean).pop() ?? expr;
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

/**
 * Best-effort dotted path for a remote expression, following `local X = ...` definitions:
 *   local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
 *   Remotes.BuyItem  ->  ReplicatedStorage.Remotes.BuyItem
 * Returns undefined when the chain can't be resolved to a service.
 */
export function resolveRemotePath(clean: string, expr: string): string | undefined {
  const segs = (e: string, depth = 0): string[] | undefined => {
    if (depth > 6) return undefined;
    const out: string[] = [];
    const s = e.replace(/\s+/g, "");
    const head = /^(?:game:GetService\(["'](\w+)["']\)|game\.(\w+)|workspace|Workspace|([A-Za-z_]\w*))/.exec(s);
    if (!head) return undefined;
    let rest = s.slice(head[0].length);
    if (head[1] || head[2]) out.push(head[1] ?? head[2]);
    else if (/^[wW]orkspace$/.test(head[0])) out.push("Workspace");
    else {
      if (head[3] === "game") return undefined;
      const def = new RegExp(`local\\s+${escapeRe(head[3])}\\s*(?::[^=\\n]+)?=\\s*([^\\n]+)`).exec(clean);
      if (!def || new RegExp(`^\\s*${escapeRe(head[3])}\\b`).test(def[1])) return undefined;
      const inner = segs(def[1].trim().replace(/\s*::.*$/, ""), depth + 1);
      if (!inner) return undefined;
      out.push(...inner);
    }
    const partRe = /^(?:\.([A-Za-z_]\w*)|:(?:WaitForChild|FindFirstChild)\(["']([^"']+)["'][^)]*\)|\[["']([^"']+)["']\])/;
    while (rest.length) {
      const p = partRe.exec(rest);
      if (!p) return undefined;
      out.push(p[1] ?? p[2] ?? p[3]);
      rest = rest.slice(p[0].length);
    }
    return out;
  };
  const r = segs(expr);
  if (!r || r.length < 2) return undefined;
  if (!/^[A-Z]/.test(r[0])) return undefined;
  return r.join(".");
}
