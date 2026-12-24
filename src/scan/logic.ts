import { analyzeParam, isEcon } from "../audit/params.js";
import { escapeRe, lineOf, matchBlockEnd } from "../luau/lex.js";
import { bodyOf, callsIn, type FnInfo, makeUnit, type ModuleSource, readFunction, Resolver, type SourceUnit } from "../luau/resolve.js";
import type { Finding, Severity } from "../types.js";
import { classOf, clientOnly, clip, finish, isLibrary, lineText, type ScanResult, type ScriptInput } from "./scripts.js";

/**
 * Server logic that looks fine line by line but breaks when an exploiter controls the timing or the signal: checks that
 * are out of date by the time they matter, purchase "finished" events used as proof of payment, server threads that
 * wait for a client, and saved data that trusts a teleport.
 */

const YIELD = /\b(?:task\.wait|wait)\s*\(|:\s*Wait\s*\(|:\s*InvokeClient\s*\(|:\s*(?!WaitForChild)\w+Async\s*\(/;
const YIELD_G = new RegExp(YIELD.source, "g");
const GIVES = /\b(?:give|grant|award|reward|unlock|deliver)\w*\s*\(|[.:]\s*(?:[Gg]ive|[Gg]rant|[Aa]ward|[Rr]eward|[Uu]nlock|[Dd]eliver|Add)\w*\s*\(/;
const MONEY_WRITE = /([A-Za-z_][\w.\[\]"']*)\s*([-+*]?=)(?!=)/g;

/** The function body with nested functions blanked, except ones that run inline (pcall(function() ... end)). */
function inlineBody(masked: string): string {
  let out = "";
  let pos = 0;
  for (const m of masked.matchAll(/\bfunction\b/g)) {
    const at = m.index!;
    if (at < pos) continue;
    if (/\bx?pcall\s*\(\s*$/.test(masked.slice(Math.max(0, at - 12), at))) continue;
    const end = matchBlockEnd(masked, at);
    out += masked.slice(pos, at) + masked.slice(at, end).replace(/[^\n]/g, " ");
    pos = end;
  }
  return out + masked.slice(pos);
}

function functionsIn(unit: SourceUnit): FnInfo[] {
  const out: FnInfo[] = [];
  for (const m of unit.masked.matchAll(/\bfunction\b/g)) {
    const fn = readFunction(unit.clean, unit.masked, m.index!);
    if (fn) out.push(fn);
  }
  return out;
}

function writesMoney(masked: string, clean: string): boolean {
  for (const m of masked.matchAll(MONEY_WRITE)) {
    const lhs = clean.slice(m.index!, m.index! + m[1].length);
    if (/[.[]/.test(lhs) && isEcon(lhs) && !/\blocal\s+$/.test(masked.slice(0, m.index!))) return true;
  }
  return false;
}

const grants = (masked: string, clean: string) => GIVES.test(masked) || writesMoney(masked, clean) || /:\s*Clone\s*\(|:\s*(?:SetAsync|UpdateAsync|IncrementAsync)\s*\(/.test(masked);

const LOCK = /\[[^\]\n]*(?:player|plr|\bp\b|[Uu]ser[Ii]d|key|id)[^\]\n]*\]\s*=\s*(?:true|os\.|tick|now\b)|\b\w*(?:busy|lock|processing|pending|inProgress|debounce)\w*\s*=\s*true|SetAttribute\s*\([^\n,]*,\s*true|[.:]\s*(?:acquire|lock|tryLock)\w*\s*\(/i;

interface Race {
  at: number;
  title: string;
  detail: string;
  severity: Severity;
  fix: string;
}

/** `if coins < price then return end` ... yield ... `coins -= price`: every call made during the wait passes the check. */
function findRaces(fn: FnInfo, unit: SourceUnit, resolver: Resolver): Race[] {
  if (!/\b(?:if|assert)\b/.test(unit.masked.slice(fn.bodyStart, fn.bodyEnd))) return [];
  const masked = inlineBody(unit.masked.slice(fn.bodyStart, fn.bodyEnd));
  const clean = unit.clean.slice(fn.bodyStart, fn.bodyEnd);
  const out: Race[] = [];
  // positions where this function gives up control
  const yields = [...masked.matchAll(YIELD_G)].map((m) => ({ at: m.index!, text: m[0].replace(/\s*\($/, "()").replace(/^:\s*/, "") }));
  for (const c of callsIn(masked)) {
    const loc = resolver.resolve(c.name, unit);
    if (loc && loc.fn.bodyStart !== fn.bodyStart && YIELD.test(inlineBody(bodyOf(loc).masked))) yields.push({ at: c.index, text: `${c.name}() (which waits)` });
  }
  if (!yields.length) return out;
  yields.sort((a, b) => a.at - b.at);
  const firstYieldAfter = (from: number, to: number) => yields.find((y) => y.at > from && y.at < to);

  // local balance = data.Coins: a snapshot that goes stale at the first yield
  const snapshots = new Map<string, string>();
  for (const m of masked.matchAll(/local\s+([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*([A-Za-z_][\w.\[\]"']*)\s*(?:\n|;|$)/g)) {
    const src = clean.slice(m.index!, m.index! + m[0].length).split("=").slice(1).join("=").trim();
    if (/[.[]/.test(src) && isEcon(src)) snapshots.set(m[1], src);
  }
  const norm = (s: string) => s.replace(/\s+/g, "").replace(/\.Value$/, "");

  for (const m of masked.matchAll(/\b(?:if|assert\s*\()([^\n]*?)(?:\bthen\b|\n)/g)) {
    const condAt = m.index!;
    const cond = clean.slice(condAt, condAt + m[0].length);
    for (const c of cond.matchAll(/([A-Za-z_][\w.\[\]"']*)\s*(?:<=?|>=?)\s*([\w.\[\]"']+)/g)) {
      for (const side of [c[1], c[2]]) {
        if (/price|cost|max|min|required|need/i.test(side.split(/[.[]/).pop() ?? side)) continue;
        const stat = snapshots.get(side) ?? side;
        if (!isEcon(stat) || !/[.[]/.test(stat)) continue;
        // the write that spends it
        const target = escapeRe(norm(stat));
        const spend = new RegExp(`(?<![\\w.])${target}(?:\\.Value)?\\s*(?:-=|=(?!=)[^\\n]*(?:${target}(?:\\.Value)?|${escapeRe(side)})\\s*-)`, "g");
        const flat = clean.slice(0); // offsets match `masked`
        for (const w of flat.matchAll(spend)) {
          if (w.index! <= condAt || masked[w.index!] === " ") continue;
          const y = firstYieldAfter(condAt, w.index!);
          if (!y) continue;
          if (LOCK.test(masked.slice(0, y.at))) continue;
          // checked again after the wait
          const between = clean.slice(y.at, w.index!);
          if (new RegExp(`${target}(?:\\.Value)?\\s*[<>]|[<>]=?\\s*${target}`).test(between)) continue;
          out.push({
            at: fn.bodyStart + w.index!,
            severity: "high",
            title: `\`${stat}\` is checked, then the script waits, then spends it`,
            detail: `The balance is checked first, but \`${y.text}\` lets other calls run before \`${lineText(clean, lineOf(clean, w.index!))}\`. A player who fires this many times at once passes the check every time with the same money: many items for the price of one, or a negative balance.`,
            fix: "Do the waiting first, then check and subtract with nothing in between. Or subtract right after the check and give it back if the later step fails. A per-player lock set before the first wait (and always cleared afterwards) also works.",
          });
          return out;
        }
      }
    }
    // if claimed[player] then return end ... yield ... claimed[player] = true
    const flag = /\bif\s+(?:not\s+)?([A-Za-z_][\w.]*\[[^\]\n]+\])\s*(?:==\s*true\s*)?then\b/.exec(cond);
    if (flag && /^\s*(?:[^\n]*\n\s*){0,3}?return\b/.test(masked.slice(condAt + m[0].length)) && !/\bif\s+not\b/.test(cond)) {
      const f = escapeRe(flag[1]);
      const set = new RegExp(`(?<![\\w.])${f}\\s*=\\s*(?!nil|false)`, "g");
      set.lastIndex = condAt + m[0].length;
      const w = set.exec(clean);
      if (!w || masked[w.index] === " ") continue;
      const y = firstYieldAfter(condAt + m[0].length, w.index);
      if (!y || LOCK.test(masked.slice(condAt + m[0].length, y.at))) continue;
      // looked at again after the wait
      if (new RegExp(`\\b(?:if|elseif)\\b[^\\n]*(?<![\\w.])${f}[^\\n]*\\bthen\\b`).test(clean.slice(y.at, w.index))) continue;
      if (!grants(masked, clean)) continue;
      out.push({
        at: fn.bodyStart + w.index,
        severity: "medium",
        title: `\`${flag[1]}\` is only set after the script waits`,
        detail: `The check for \`${flag[1]}\` runs first, but the flag isn't set until after \`${y.text}\`. Calls fired during the wait all get past the check, so a one-time reward (code, daily, claim) can be taken several times.`,
        fix: "Set the flag on the line right after the check, before anything that waits, and clear it again if the work fails.",
      });
      return out;
    }
  }
  return out;
}

/** The function connected at `after` (a literal or a name). */
function connected(unit: SourceUnit, resolver: Resolver, after: number): { clean: string; masked: string; params: FnInfo["params"]; unit: SourceUnit } | null {
  if (unit.masked.startsWith("function", after)) {
    const fn = readFunction(unit.clean, unit.masked, after);
    return fn && { clean: unit.clean.slice(fn.bodyStart, fn.bodyEnd), masked: unit.masked.slice(fn.bodyStart, fn.bodyEnd), params: fn.params, unit };
  }
  const nm = /^([A-Za-z_][\w.:]*)/.exec(unit.masked.slice(after));
  const loc = nm && resolver.resolve(nm[1]);
  return loc ? { ...bodyOf(loc), params: loc.fn.params, unit: loc.unit } : null;
}

/** The body plus the functions it calls (two levels), joined. */
function withCallees(body: { clean: string; masked: string; unit: SourceUnit }, resolver: Resolver): { clean: string; masked: string } {
  const seen = new Set<unknown>();
  let clean = body.clean;
  let masked = body.masked;
  const walk = (m: string, unit: SourceUnit, depth: number) => {
    if (depth > 2) return;
    for (const c of callsIn(m)) {
      const loc = resolver.resolve(c.name, unit);
      if (!loc || seen.has(loc.fn)) continue;
      seen.add(loc.fn);
      const b = bodyOf(loc);
      clean += "\n" + b.clean;
      masked += "\n" + b.masked;
      walk(b.masked, loc.unit, depth + 1);
    }
  };
  walk(body.masked, body.unit, 1);
  return { clean, masked };
}

const PASS_CHECK = /UserOwnsGamePassAsync|PromptGamePassPurchaseFinished/;

export function scanLogic(scripts: ScriptInput[]): ScanResult {
  const findings: Finding[] = [];
  const modules: ModuleSource[] = scripts
    .filter((s) => classOf(s) === "ModuleScript" && !clientOnly(s) && !isLibrary(s.path) && s.source)
    .map((s) => ({ file: s.path, code: s.source }));

  for (const s of scripts) {
    if (!s.source || clientOnly(s) || isLibrary(s.path)) continue;
    const unit = makeUnit(s.source);
    const { clean, masked } = unit;
    // a shared module that only talks to the local player is client code
    if (classOf(s) === "ModuleScript" && /\bLocalPlayer\b/.test(masked)) continue;
    const resolver = new Resolver(unit, modules.filter((m) => m.file !== s.path));
    const add = (idx: number, f: Omit<Finding, "remote" | "file" | "source" | "line" | "evidence">) => {
      const line = lineOf(clean, idx);
      findings.push({ ...f, remote: s.path, file: s.path, line, evidence: clip(lineText(s.source, line)), source: "static" });
    };

    // ---------- CHECK_THEN_WAIT ----------
    if (YIELD.test(masked)) {
      for (const fn of functionsIn(unit)) {
        for (const r of findRaces(fn, unit, resolver)) add(r.at, { rule: "CHECK_THEN_WAIT", severity: r.severity, title: r.title, detail: r.detail, fix: r.fix });
      }
    }

    // ---------- PURCHASE_SIGNAL_TRUSTED ----------
    for (const m of masked.matchAll(/\.\s*(Prompt(?:Product|Bulk)?PurchaseFinished)\s*:\s*(?:Connect|Once)\s*\(\s*/g)) {
      const fn = connected(unit, resolver, m.index! + m[0].length);
      if (!fn) continue;
      const all = withCallees(fn, resolver);
      if (!grants(all.masked, all.clean) || /PlayerOwnsAsset|PlayerOwnsBundle/.test(all.masked)) continue;
      const product = m[1] === "PromptProductPurchaseFinished";
      add(m.index!, {
        rule: "PURCHASE_SIGNAL_TRUSTED",
        severity: product ? "critical" : "high",
        title: `Gives the purchase when \`${m[1]}\` fires`,
        detail: `\`${m[1]}\` comes from the player's client and can be faked: an exploiter can say "I bought it" without paying. Roblox's docs say never to use it to confirm a purchase.`,
        fix: product
          ? "Grant developer products only in MarketplaceService.ProcessReceipt (or BindReceiptHandler). Use this event only to close UI."
          : "Check ownership on the server before giving anything: MarketplaceService:PlayerOwnsAssetAsync / PlayerOwnsBundleAsync, in a pcall.",
      });
    }

    // ---------- PASS_TRIAL_SAVED ----------
    if (PASS_CHECK.test(masked) && !/GetPassOwnershipAsync/.test(masked)) {
      let reported = false;
      const bodies: { clean: string; masked: string; at: number }[] = [];
      for (const m of masked.matchAll(/PromptGamePassPurchaseFinished\s*:\s*(?:Connect|Once)\s*\(\s*/g)) {
        const fn = connected(unit, resolver, m.index! + m[0].length);
        if (fn) bodies.push({ ...fn, at: m.index! });
      }
      for (const fn of functionsIn(unit)) {
        const b = unit.masked.slice(fn.bodyStart, fn.bodyEnd);
        if (/UserOwnsGamePassAsync/.test(inlineBody(b))) bodies.push({ clean: unit.clean.slice(fn.bodyStart, fn.bodyEnd), masked: b, at: fn.bodyStart + b.search(/UserOwnsGamePassAsync/) });
      }
      for (const b of bodies) {
        if (reported) break;
        const pays = [...b.masked.matchAll(/([A-Za-z_][\w.\[\]"']*)\s*\+=/g)].some((m) => isEcon(b.clean.slice(m.index!, m.index! + m[1].length)));
        const saves = /\.Data\.[\w.[\]"' ]*=(?!=)|\b[Pp]rofile[\w.[\]"']*\.[\w.[\]"']+\s*=(?!=)/.test(b.masked);
        if (!pays && !saves) continue;
        reported = true;
        add(b.at, {
          rule: "PASS_TRIAL_SAVED",
          severity: "low",
          title: pays ? "Game pass check hands out something permanent" : "Game pass result is written into saved data",
          detail: "If you turn on free trials for this pass, UserOwnsGamePassAsync and PromptGamePassPurchaseFinished say \"yes\" during the trial too. A player can start a trial, get the coins or the saved flag, and keep them after it ends.",
          fix: "Give perks by checking ownership each time the player joins, without saving it. Before a permanent reward, confirm `MarketplaceService:GetPassOwnershipAsync(player, passId).Owned` is true. If trials stay off for this pass, no change is needed.",
        });
      }
    }

    // ---------- INVOKE_CLIENT ----------
    for (const m of masked.matchAll(/(?<!function\s[\w.]*)([A-Za-z_][\w.]*)\s*:\s*InvokeClient\s*\(/g)) {
      const fn = functionsIn(unit).filter((f) => f.bodyStart < m.index! && f.bodyEnd > m.index!).pop();
      const body = fn ? masked.slice(fn.bodyStart, fn.bodyEnd) : masked;
      // a helper that wraps the call for the rest of the game, or a call with its own timeout
      if (/timeout|time_out/i.test(body) || (/task\.(?:spawn|defer|delay)/.test(body) && /task\.(?:wait|delay)|:\s*Wait\s*\(/.test(body))) continue;
      // `function Net:InvokeClient(...) return self.remote:InvokeClient(...) end`: judged where it is called
      if (/^\s*\.\.\.\s*\)/.test(masked.slice(m.index! + m[0].length))) continue;
      const line = masked.slice(masked.lastIndexOf("\n", m.index!) + 1, m.index!);
      const uses = /=\s*[^=]*$/.test(line) || /\bif\b|\breturn\b/.test(line);
      const looped = /\b(?:for|while|repeat)\b/.test(body.slice(0, m.index! - (fn?.bodyStart ?? 0)));
      add(m.index!, {
        rule: "INVOKE_CLIENT",
        severity: looped || uses ? "medium" : "low",
        title: "Server waits for a client to answer (InvokeClient)",
        detail: `The player decides if and when \`InvokeClient\` returns. An exploiter never answers, and this thread stops here for good${looped ? ": the rest of the loop (other players, the round) never runs" : ""}.${uses ? " Whatever does come back is client data, as untrusted as a remote argument." : ""}`,
        fix: "Use two RemoteEvents: ask with FireClient, take the answer in OnServerEvent, validate it like any remote argument, and carry on without it after a few seconds.",
      });
    }

    // ---------- TELEPORT_DATA_TRUSTED ----------
    if (/GetJoinData|TeleportData|LaunchData/.test(masked)) {
      const scopes = functionsIn(unit).filter((f) => /GetJoinData|TeleportData|LaunchData/.test(masked.slice(f.bodyStart, f.bodyEnd)));
      const innermost = scopes.filter((f) => !scopes.some((g) => g !== f && g.bodyStart > f.bodyStart && g.bodyEnd < f.bodyEnd));
      for (const f of innermost) {
        const mb = masked.slice(f.bodyStart, f.bodyEnd);
        const cb = clean.slice(f.bodyStart, f.bodyEnd);
        const vars = [...mb.matchAll(/local\s+([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*[^\n]*(?:GetJoinData\s*\(|\.TeleportData\b|\.LaunchData\b)/g)].map((m) => m[1]);
        let line: number | undefined;
        for (const v of vars) {
          const facts = analyzeParam(v, undefined, cb, mb, undefined);
          if (facts.economySinkLine !== undefined && !facts.upperBound) line = facts.economySinkLine;
          // stats.Coins = data.coins
          const copy = cb.split("\n").findIndex((l) => {
            const m = /^\s*([\w.:()"'[\]]+)\s*\+?=(?!=)\s*(.*)$/.exec(l);
            return m && isEcon(m[1]) && new RegExp(`(?<![\\w.])${escapeRe(v)}\\s*[.[]`).test(m[2]);
          });
          if (line === undefined && copy >= 0) line = copy + 1;
        }
        if (line === undefined) {
          const i = mb.split("\n").findIndex((l, k) => /=[^=].*(?:GetJoinData\s*\(\s*\)|TeleportData)\s*\.\s*(?:TeleportData\s*\.\s*)?\w+/.test(l) && !/^\s*local\b/.test(l) && isEcon(cb.split("\n")[k].split("=")[0]));
          if (i >= 0) line = i + 1;
        }
        if (line === undefined) continue;
        const idx = f.bodyStart + cb.split("\n").slice(0, line - 1).join("\n").length + 1;
        add(Math.min(idx, f.bodyEnd - 1), {
          rule: "TELEPORT_DATA_TRUSTED",
          severity: "high",
          title: "Currency or stats are restored from teleport data",
          detail: "Teleport data travels through the player's client. They can rejoin with the same data after spending the money, or arrive with data from an old teleport, and get it all back.",
          fix: "Save to a DataStore (or MemoryStore) before the teleport and load it on the other side. Use teleport data only for things like which map or party to join.",
        });
      }
    }

    // ---------- SERVER_WALKSPEED_CHECK ----------
    const speed = /\.(WalkSpeed|JumpPower|JumpHeight)\s*(?:>|~=)|GetPropertyChangedSignal\s*\(\s*["'](WalkSpeed|JumpPower|JumpHeight)/.exec(clean);
    if (speed && /:\s*Kick\s*\(|BanAsync|:\s*LoadCharacter\s*\(/.test(masked) && !/MovementGuard/.test(masked)) {
      add(speed.index, {
        rule: "SERVER_WALKSPEED_CHECK",
        severity: "low",
        title: `Speed check that reads \`${speed[1] ?? speed[2]}\` on the server never sees a speed hack`,
        detail: "When an exploiter changes WalkSpeed or JumpPower on their own client, the server's copy keeps its old value. This check never fires for them.",
        fix: "Measure how far each character really moved per second on the server. The MovementGuard module does this and sets players back instead of kicking.",
      });
    }

    // ---------- ADMIN_BY_NAME ----------
    for (const m of clean.matchAll(/\b(?:player|plr|speaker|sender)\.(DisplayName|Name)\s*==\s*["'][^"'\n]+["']|\b\w*(?:[Aa]dmin|ADMIN|[Oo]wner|OWNER|[Ss]taff|STAFF|[Mm]oderator|[Ww]hitelist|WHITELIST)\w*\s*\[\s*\w+\.(DisplayName|Name)\s*\]|table\.find\s*\(\s*\w*(?:[Aa]dmin|ADMIN|[Oo]wner|OWNER|[Ss]taff|STAFF|[Mm]oderator|[Ww]hitelist|WHITELIST)\w*\s*,\s*\w+\.(DisplayName|Name)\s*\)/g)) {
      if (masked[m.index!] === " ") continue;
      const display = (m[1] ?? m[2] ?? m[3]) === "DisplayName";
      add(m.index!, {
        rule: "ADMIN_BY_NAME",
        severity: display ? "high" : "low",
        title: display ? "Admin rights given by display name" : "Player recognised by username instead of UserId",
        detail: display
          ? "Anyone can set their display name to match yours. This check gives them whatever it unlocks."
          : "Usernames can change, so the check breaks when they do. UserIds never change.",
        fix: "Compare `player.UserId` with a server-side list of ids, or use `player:GetRankInGroup(GROUP_ID)`.",
      });
      break;
    }

    // ---------- SHARED_DEFAULT_TABLE ----------
    const sharedSeen = new Set<string>();
    for (const m of masked.matchAll(/\[[^\]\n]*(?:player|plr|[Uu]ser[Ii]d|\bp\b)[^\]\n]*\]\s*=\s*(?:[^\n=]*\bor\s+)?([A-Za-z_]\w*)\s*(?=\n|;|$)/g)) {
      const name = m[1];
      if (sharedSeen.has(name)) continue;
      const def = new RegExp(`^local\\s+${escapeRe(name)}\\s*(?::[^=\\n]+)?=\\s*\\{`, "m").exec(masked);
      if (!def || !/\S/.test(masked.slice(def.index + def[0].length, matchBrace(masked, def.index + def[0].length - 1)))) continue;
      if (new RegExp(`\\bfunction\\b[^\\n]*$`).test(masked.slice(masked.lastIndexOf("\n", m.index!) + 1, m.index!))) continue;
      sharedSeen.add(name);
      add(m.index!, {
        rule: "SHARED_DEFAULT_TABLE",
        severity: "high",
        title: `Every new player gets the same \`${name}\` table`,
        detail: `Tables are passed by reference, so every player without a save shares one \`${name}\`. When one of them earns coins, all of them have those coins, and they all get saved.`,
        fix: `Copy it for each player: \`table.clone(${name})\`, or a deep copy if it has tables inside (table.clone only copies the top level).`,
      });
    }
  }

  return finish(findings, scripts.length);
}

function matchBrace(masked: string, open: number): number {
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    if (masked[i] === "{") depth++;
    else if (masked[i] === "}" && --depth === 0) return i;
  }
  return masked.length;
}

