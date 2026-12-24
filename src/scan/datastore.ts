import { auditSource } from "../audit/audit.js";
import { isIfExpression, escapeRe, matchBlockEnd, matchParen } from "../luau/lex.js";
import { leafName, makeUnit, type SourceUnit, splitArgs } from "../luau/resolve.js";
import type { Finding } from "../types.js";
import { clientOnly, clip, finish, isLibrary, lineAtIndex, lineText, type ScanResult, type ScriptInput } from "./scripts.js";

// HttpService:GetAsync is a web request, not a DataStore call
const DS_CALL = /(?<![Hh]ttp\w*\s*):\s*(GetAsync|SetAsync|UpdateAsync|IncrementAsync|RemoveAsync|GetSortedAsync)\s*\(/g;
const SESSION_LOCK = /ProfileService|ProfileStore|Profile\s*:\s*|LoadProfileAsync|StartSessionAsync|SessionLock|sessionLock|session_lock|MemoryStoreService|ActiveSession|\.Session\b|lockedBy|LockedBy|[=~]=\s*game\.JobId|JobId\s*[=~]=/;

/** Character ranges covered by pcall(function() ... end) / pcall(store.X, store, ...) / xpcall. */
function protectedRanges(masked: string, unit: SourceUnit): [number, number][] {
  const out: [number, number][] = [];
  // helpers that run a callback inside pcall: retry(function() ... end), safeCall(fn), or anything defined here with pcall
  const helpers = new Set<string>();
  for (const d of unit.defs) {
    const body = masked.slice(d.bodyStart, d.bodyEnd);
    if (d.params.some((p) => new RegExp(`\\bx?pcall\\s*\\(\\s*${escapeRe(p.name)}\\b`).test(body))) helpers.add(leafName(d.name));
  }
  const names = [...helpers].map(escapeRe).join("|") || "(?!)";
  const calls = new RegExp(`\\b(?:x?pcall|Promise\\.try|Promise\\.new|\\w*(?:[Rr]etry|[Ss]afe|[Pp]rotect|[Aa]ttempt|[Tt]ry)\\w*|${names})\\s*\\(`, "g");
  for (const m of masked.matchAll(calls)) {
    if (/\bfunction\s+[\w.:]*$/.test(masked.slice(Math.max(0, m.index! - 40), m.index!))) continue;
    const open = (m.index ?? 0) + m[0].length - 1;
    const fn = masked.indexOf("function", open);
    const close = matchParen(masked, open);
    if (fn !== -1 && fn < close) out.push([fn, matchBlockEnd(masked, fn)]);
    else out.push([open, close]);
    // pcall(loadData, player) / pcall(function() self:load(player) end): that function runs protected
    const inner = masked.slice(open + 1, fn !== -1 && fn < close ? matchBlockEnd(masked, fn) : close);
    for (const d of unit.defs) {
      if (new RegExp(`(?<![\\w])${escapeRe(leafName(d.name))}\\s*(?:[(,)]|$)`).test(inner) && /Async\s*\(/.test(masked.slice(d.bodyStart, d.bodyEnd))) out.push([d.bodyStart, d.bodyEnd]);
    }
  }
  return out;
}

/**
 * SetAsync is only a problem for a player's own save. Leaderboards (OrderedDataStore), global records and one-off flags
 * (`SetAsync("code_" .. id, true)`) are fine.
 */
function savesPlayerData(clean: string, receiver: string, [key = "", value = ""]: string[]): boolean {
  const leaf = receiver.split(".").pop() ?? "";
  if (/leaderboard|board|ordered|ranking|winners|global|ban/i.test(leaf)) return false;
  if (leaf && new RegExp(`\\b${escapeRe(leaf)}\\s*(?::[^=\\n]+)?=[^\\n]*GetOrderedDataStore`).test(clean)) return false;
  if (/^\s*(?:true|false|-?[\d.]+|["'][^"']*["']|os\.time\(\)|\{\s*\})\s*$/.test(value)) return false;
  if (/^\s*["'][^"']*["']\s*$/.test(key)) return false;
  if (/UserId|\bplayer|\bplr|uid|playerKey|userKey/i.test(key)) return true;
  // local key = "Player_" .. player.UserId
  const id = /^\s*([A-Za-z_]\w*)\s*$/.exec(key)?.[1];
  const def = id && new RegExp(`\\b${id}\\s*(?::[^=\\n]+)?=(?!=)\\s*([^\\n]+)`).exec(clean)?.[1];
  return !!def && /UserId|player|plr|uid|key/i.test(def);
}

/**
 * After `local ok, data = pcall(... GetAsync ...)`: where does a failed load turn into default data?
 * Returns the offset of that code, or undefined when failure is handled.
 */
function defaultsAfterFailedLoad(masked: string, from: number, ok: string, data: string): number | undefined {
  // the rest of the enclosing function
  let end = masked.length;
  for (const f of masked.matchAll(/\bfunction\b/g)) {
    if (f.index! > from) break;
    const e = matchBlockEnd(masked, f.index!);
    if (e > from) end = Math.min(end, e);
  }
  const rest = masked.slice(from, end);
  const HANDLED = /:\s*Kick\s*\(|\berror\s*\(|\w*(?:[Ff]ail|[Ll]oaded|[Cc]anSave|[Dd]oNotSave|[Dd]ontSave|[Ee]rrored)\w*(?:\[[^\]]*\])?\s*=|SetAttribute\s*\(|\bcontinue\b|\bretry|\battempt/;
  const o = escapeRe(ok);
  const d = escapeRe(data);
  // `loaded[player] = success`: the result is remembered, so the save can look at it
  if (new RegExp(`[\\w\\])]\\s*(?<![=~<>])=\\s*${o}\\s*(?:$|;|\\n)`, "m").test(rest)) return undefined;
  // `until ok`: retries until it works
  if (new RegExp(`\\buntil\\b[^\\n]*\\b${o}\\b`).test(masked.slice(from, Math.min(masked.length, from + 600))) && !new RegExp(`\\b${o}\\s+or\\b|\\bor\\b`).test(/\buntil\b[^\n]*/.exec(masked.slice(from))?.[0] ?? "")) return undefined;
  for (const m of rest.matchAll(new RegExp(`\\bif\\s+(not\\s+)?${o}\\s+(and\\s+[^\\n]*?)?then\\b|\\bif\\s+${o}\\s*==\\s*false\\s+then\\b`, "g"))) {
    const at = m.index!;
    const blockEnd = matchBlockEnd(rest, at);
    const block = rest.slice(at + m[0].length, blockEnd);
    const elseAt = topLevelElse(block);
    const failed = m[1] || /==\s*false/.test(m[0]) ? block.slice(0, elseAt ?? block.length) : elseAt === undefined ? undefined : block.slice(elseAt);
    if (m[2] && !m[1]) {
      // `if ok and data then ... else data = defaults end`: the else also runs when the load failed
      if (failed !== undefined && !/:\s*Kick\s*\(|\berror\s*\(|[Ff]ail|\bif\b/.test(failed) && /=\s*[^=\n]+|\breturn\s+(?!nil|false)\w/.test(failed) && /[Dd]efault|DEFAULT|TEMPLATE|[Tt]emplate|\{/.test(failed)) return from + at + m[0].length + elseAt!;
      if (failed !== undefined) return undefined;
      continue;
    }
    if (failed !== undefined) {
      if (HANDLED.test(failed) || /^\s*(?:[\w.]+\s*\([^\n]*\)\s*)*return\s*(?:nil\b|false\b|\n|;|$)/.test(failed)) return undefined;
      const def = /=\s*(?:\w*(?:[Dd]efault|DEFAULT|TEMPLATE|[Tt]emplate)\w*|\{)|\breturn\s+(?:\w*(?:[Dd]efault|DEFAULT|TEMPLATE|[Tt]emplate)\w*|\{)|table\.clone|[Cc]opy/.exec(failed);
      if (def) return from + at + m[0].length + (elseAt !== undefined && !m[1] ? elseAt : 0) + def.index;
    } else return undefined; // only acts on success, nothing given on failure
  }
  // `(ok and data) or DEFAULT`, `data or DEFAULT` with ok never looked at
  const inline = new RegExp(`\\b${o}\\s+and\\s+${d}[^\\n]*\\bor\\s+(?!nil\\b|false\\b)[\\w{]`).exec(rest);
  if (inline) return from + inline.index;
  if (!new RegExp(`\\b${o}\\b`).test(rest)) {
    const bare = new RegExp(`(?<![\\w.])${d}\\s+or\\s+(?!nil\\b|false\\b)[\\w{]`).exec(rest);
    if (bare) return from + bare.index;
  }
  return undefined;
}

/** Offset of the `else` that belongs to the block itself. */
function topLevelElse(block: string): number | undefined {
  let depth = 0;
  for (const m of block.matchAll(/\b(function|if|do|repeat|end|until|else)\b/g)) {
    if (m[1] === "else" && depth === 0) return m.index! + 4;
    if (m[1] === "end" || m[1] === "until") depth--;
    else if (m[1] !== "else" && !(m[1] === "if" && isIfExpression(block, m.index!))) depth++;
  }
  return undefined;
}

export function auditDataStores(scripts: ScriptInput[]): ScanResult {
  const findings: Finding[] = [];
  let savesOnLeave: { s: ScriptInput; idx: number } | undefined;
  let bindToClose = false;
  let loadsPlayerData: { s: ScriptInput; idx: number } | undefined;
  let sessionLock = false;
  let usesDataStores = false;

  for (const s of scripts) {
    const src = s.source ?? "";
    if (clientOnly(s)) continue;
    if (isLibrary(s.path)) {
      if (SESSION_LOCK.test(s.path)) sessionLock = true;
      continue;
    }
    const unit = makeUnit(src);
    const { clean, masked } = unit;
    if (!/DataStoreService|GetDataStore|GetAsync|SetAsync|UpdateAsync|ProcessReceipt/.test(masked)) continue;
    usesDataStores = usesDataStores || /DataStoreService|GetDataStore/.test(masked);
    const add = (f: Omit<Finding, "remote" | "file" | "source">) => findings.push({ ...f, remote: s.path, file: s.path, source: "static" });
    const ranges = protectedRanges(masked, unit);
    if (/\bBindToClose\b/.test(masked)) bindToClose = true;
    if (SESSION_LOCK.test(clean)) sessionLock = true;

    for (const m of masked.matchAll(DS_CALL)) {
      const idx = m.index ?? 0;
      const line = lineAtIndex(src, idx);
      const text = lineText(src, line);
      const callLine = clean.split("\n")[line - 1] ?? "";
      const inPcall = ranges.some(([a, b]) => idx >= a && idx <= b) || /pcall\s*\(\s*[\w.]+\.(?:Get|Set|Update|Increment|Remove)Async/.test(callLine);
      if (!inPcall) {
        add({
          rule: "DS_NO_PCALL", severity: "medium",
          title: `${m[1]} without pcall`,
          detail: "DataStore calls fail regularly (throttling, outages). Without pcall the error stops this script, so the load or save silently never happens and players lose progress.",
          line, evidence: clip(text),
          fix: "Wrap the call in pcall and retry (SafeDataStore does both), and don't let the player play on a failed load.",
        });
      }
      const args = splitArgs(masked, idx + m[0].length, matchParen(masked, idx + m[0].length - 1)).map(([a, b]) => clean.slice(a, b));
      const receiver = /([\w.]+)\s*$/.exec(masked.slice(Math.max(0, idx - 80), idx))?.[1] ?? "";
      if (m[1] === "SetAsync" && savesPlayerData(clean, receiver, args)) {
        add({
          rule: "DS_SETASYNC_PLAYER_DATA", severity: "medium",
          title: "Player data saved with SetAsync",
          detail: "SetAsync blindly overwrites the stored value. If two servers save the same player (rejoin, teleport) or a load failed, newer data is replaced with older or empty data.",
          line, evidence: clip(text),
          fix: "Save with UpdateAsync and check the old value inside the transform (SafeDataStore:update does this).",
        });
      }
      if ((m[1] === "GetAsync" || m[1] === "UpdateAsync") && /UserId/.test(callLine) && !loadsPlayerData) loadsPlayerData = { s, idx };
    }

    // ---------- DS_LOAD_FAIL_SAVES_DEFAULTS ----------
    if (/:\s*(?:SetAsync|UpdateAsync)\s*\(/.test(masked) || scripts.some((o) => o !== s && !isLibrary(o.path) && /:\s*(?:SetAsync|UpdateAsync)\s*\(/.test(o.source ?? ""))) {
      for (const m of masked.matchAll(/local\s+([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*)\s*=\s*pcall\s*\(/g)) {
        const open = m.index! + m[0].length - 1;
        const close = matchParen(masked, open);
        if (!/GetAsync/.test(masked.slice(open, close)) || !/UserId|player|plr|key|Key/.test(clean.slice(open, close)) || /GetOrderedDataStore|GetSortedAsync/.test(clean.slice(open, close))) continue;
        const at = defaultsAfterFailedLoad(masked, close + 1, m[1], m[2]);
        if (at === undefined) continue;
        const line = lineAtIndex(src, at);
        add({
          rule: "DS_LOAD_FAIL_SAVES_DEFAULTS", severity: "high",
          title: "A failed load gives the player a fresh save",
          detail: "When GetAsync fails (Roblox outage, throttling), the player starts with default data, and the next save writes those defaults over their real progress. One bad minute can wipe everyone who joined during it.",
          line, evidence: clip(lineText(src, line)),
          fix: `Treat "couldn't load" differently from "has no data". If \`${m[1]}\` is false after a few retries, kick the player with a friendly message, or mark them as not loaded and skip saving for them.`,
        });
        break;
      }
    }

    // ---------- DS_UPDATE_IGNORES_OLD ----------
    for (const m of masked.matchAll(/:\s*UpdateAsync\s*\(/g)) {
      const open = m.index! + m[0].length - 1;
      const args = splitArgs(masked, open + 1, matchParen(masked, open));
      if (!args[1]) continue;
      const cb = /^\s*function\s*\(([^)]*)\)([\s\S]*)$/.exec(masked.slice(...args[1]));
      if (!cb) continue;
      const old = cb[1].split(/[,:]/)[0].trim();
      if (old && old !== "_" && new RegExp(`(?<![\\w.])${escapeRe(old)}\\b`).test(cb[2])) continue;
      // returning nil or an empty value is a deliberate clear
      if (/\breturn\s*(?:nil|false|\{\s*\}|["'\d])/.test(cb[2]) || !savesPlayerData(clean, "", [clean.slice(...args[0]), "x"])) continue;
      const line = lineAtIndex(src, m.index!);
      add({
        rule: "DS_UPDATE_IGNORES_OLD", severity: "medium",
        title: "UpdateAsync ignores what is already saved",
        detail: "UpdateAsync only protects data if the callback looks at the old value. This one returns the server's copy no matter what, which is the same as SetAsync: a server with older data overwrites newer data.",
        line, evidence: clip(lineText(src, line)),
        fix: "Read the old value in the callback and compare a version or session lock before returning the new one. Return nil to cancel the save. ProfileStore handles all of this for you.",
      });
    }

    // saving in PlayerRemoving
    for (const m of masked.matchAll(/PlayerRemoving\s*:\s*Connect\s*\(/g)) {
      const start = (m.index ?? 0) + m[0].length;
      const fnIdx = masked.indexOf("function", start);
      const end = fnIdx >= 0 && fnIdx - start < 5 ? matchBlockEnd(masked, fnIdx) : masked.indexOf(")", start);
      const body = masked.slice(start, end);
      const callsNamed = /^\s*([A-Za-z_][\w.:]*)\s*\)/.exec(masked.slice(start));
      if (/SetAsync|UpdateAsync|IncrementAsync|[Ss]ave/.test(body) || (callsNamed && /[Ss]ave/.test(callsNamed[1]))) savesOnLeave = savesOnLeave ?? { s, idx: m.index ?? 0 };
    }

    // ProcessReceipt and client values written to DataStores, from the remote auditor
    for (const f of auditSource(src, s.path).findings) {
      if (/^RECEIPT_|^CLIENT_DATASTORE_WRITE$/.test(String(f.rule))) findings.push(f);
    }
  }

  if (savesOnLeave && !bindToClose) {
    const { s, idx } = savesOnLeave;
    const line = lineAtIndex(s.source, idx);
    findings.push({
      rule: "DS_NO_BINDTOCLOSE", severity: "medium", remote: s.path, file: s.path, line, source: "static",
      title: "Saves on PlayerRemoving but never in BindToClose",
      detail: "When a server shuts down (updates, crashes, last player leaving), PlayerRemoving may not get to finish. Without game:BindToClose saving every player, recent progress and purchases are lost.",
      evidence: clip(lineText(s.source, line)),
      fix: "Add game:BindToClose that saves every player and waits for the saves (SafeDataStore.bindToClose).",
    });
  }
  if (usesDataStores && loadsPlayerData && !sessionLock) {
    const { s, idx } = loadsPlayerData;
    const line = lineAtIndex(s.source, idx);
    findings.push({
      rule: "DS_NO_SESSION_LOCK", severity: "medium", remote: s.path, file: s.path, line, source: "static",
      title: "Player data has no session locking",
      detail: "Nothing stops two servers from loading the same player's data at once (fast rejoin, teleport). Each server then saves its own copy, so items traded or spent in one server come back from the other: the classic duplication glitch.",
      evidence: clip(lineText(s.source, line)),
      fix: "Use a session-locking library such as ProfileStore, or store a lock (server JobId + timestamp) in the data with UpdateAsync and refuse to load while another server holds it.",
    });
  }
  return finish(findings, scripts.length);
}
