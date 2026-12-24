import { auditSource } from "../audit/audit.js";
import { escapeRe, matchBlockEnd, matchParen } from "../luau/lex.js";
import { leafName, makeUnit, type SourceUnit, splitArgs } from "../luau/resolve.js";
import type { Finding } from "../types.js";
import { clientOnly, clip, finish, isLibrary, lineAtIndex, lineText, type ScanResult, type ScriptInput } from "./scripts.js";

// HttpService:GetAsync is a web request, not a DataStore call
const DS_CALL = /(?<![Hh]ttp\w*\s*):\s*(GetAsync|SetAsync|UpdateAsync|IncrementAsync|RemoveAsync|GetSortedAsync)\s*\(/g;
const SESSION_LOCK = /ProfileService|ProfileStore|Profile\s*:\s*|LoadProfileAsync|StartSessionAsync|SessionLock|sessionLock|session_lock|MemoryStoreService|ActiveSession|\.Session\b|lockedBy|LockedBy/;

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
