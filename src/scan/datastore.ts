import { auditSource } from "../audit/audit.js";
import { lex, matchBlockEnd, matchParen } from "../luau/lex.js";
import type { Finding } from "../types.js";
import { clip, finish, lineAtIndex, lineText, type ScanResult, type ScriptInput } from "./scripts.js";

// HttpService:GetAsync is a web request, not a DataStore call
const DS_CALL = /(?<![Hh]ttp\w*\s*):\s*(GetAsync|SetAsync|UpdateAsync|IncrementAsync|RemoveAsync|GetSortedAsync)\s*\(/g;
const SESSION_LOCK = /ProfileService|ProfileStore|Profile\s*:\s*|LoadProfileAsync|StartSessionAsync|SessionLock|sessionLock|session_lock|MemoryStoreService|ActiveSession|\.Session\b|lockedBy|LockedBy/;

/** Character ranges covered by pcall(function() ... end) / pcall(store.X, store, ...) / xpcall. */
function protectedRanges(masked: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of masked.matchAll(/\b(?:x?pcall|Promise\.try|Promise\.new|task\.spawn\s*\(\s*pcall)\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const fn = masked.indexOf("function", open);
    const close = matchParen(masked, open);
    if (fn !== -1 && fn < close) out.push([fn, matchBlockEnd(masked, fn)]);
    else out.push([open, close]);
  }
  return out;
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
    const { clean, masked } = lex(src);
    if (!/DataStoreService|GetDataStore|GetAsync|SetAsync|UpdateAsync|ProcessReceipt/.test(masked)) continue;
    usesDataStores = usesDataStores || /DataStoreService|GetDataStore/.test(masked);
    const add = (f: Omit<Finding, "remote" | "file" | "source">) => findings.push({ ...f, remote: s.path, file: s.path, source: "static" });
    const ranges = protectedRanges(masked);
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
      if (m[1] === "SetAsync" && /UserId|player|plr|Player|data|Data|save|Save|profile/i.test(callLine)) {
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
