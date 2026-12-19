import { extractHandlers, remoteLeaf } from "../luau/handlers.js";
import { escapeRe, lex, lineOf, matchBlockEnd } from "../luau/lex.js";
import type { Finding, Severity } from "../types.js";
import { classOf, clip, finish, lineText, type ScanResult, type ScriptInput } from "./scripts.js";

/**
 * Checks that only run on the client. Exploiters control their own client: they can skip any `if`, delete any
 * LocalScript and fire any remote by hand. So a gamepass check, an anti-cheat or a stat change that lives only in a
 * LocalScript protects nothing. These rules look at client code and, where the server scripts are given too, at
 * whether the server repeats the check.
 */

type GateKind = "gamepass" | "group" | "asset" | "premium" | "admin";

const GATES: [RegExp, GateKind][] = [
  [/UserOwnsGamePassAsync/, "gamepass"],
  [/PlayerOwnsAsset|PlayerOwnsBundle/, "asset"],
  [/IsInGroup|GetRankInGroup|GetRoleInGroup/, "group"],
  [/MembershipType\s*==\s*Enum\.MembershipType\.Premium/, "premium"],
  [/\btable\.find\s*\(\s*[A-Za-z_]*(?:[Aa]dmin|ADMIN|[Oo]wner|OWNER|[Mm]od(?:erator)?s\b|MODS|[Ss]taff|STAFF|[Ww]hitelist|WHITELIST)\w*\s*,|\b[A-Za-z_]*(?:[Aa]dmin|ADMIN|[Ss]taff|STAFF|[Ww]hitelist|WHITELIST)\w*\s*\[\s*[\w.]*UserId\s*\]/, "admin"],
];
const ANY_GATE = new RegExp(GATES.map(([re]) => re.source).join("|"));
const GATE_LABEL: Record<GateKind, string> = {
  gamepass: "gamepass", asset: "asset ownership", group: "group/rank", premium: "Premium", admin: "admin",
};
const SERVER_GATE: Record<GateKind, RegExp> = {
  gamepass: /UserOwnsGamePassAsync/,
  asset: /PlayerOwnsAsset|PlayerOwnsBundle/,
  group: /IsInGroup|GetRankInGroup|GetRoleInGroup/,
  premium: /MembershipType/,
  admin: /[Aa]dmin|ADMIN|[Ss]taff|STAFF|[Ww]hitelist|WHITELIST|[Oo]wner|OWNER/,
};
/** A server handler that calls a helper like `hasVip(player)` or `PassService:Owns(...)` counts as checking. */
const SERVER_HELPER = /\b(?:\w*[Oo]wns\w*|has[A-Z]\w*|is(?:Vip|VIP|Admin|Mod|Staff|Premium|Member|Allowed)\w*|can[A-Z]\w*|check\w*|verify\w*)\s*[(:]/;

const REMOTE_CALL = /([A-Za-z_][\w.]*(?:\s*:\s*(?:WaitForChild|FindFirstChild)\s*\(\s*["'][^"']+["']\s*\))*(?:\.[A-Za-z_]\w*)*)\s*:\s*(FireServer|InvokeServer)\s*\(/g;
const WORLD_EFFECT: [RegExp, string][] = [
  [/\.CanCollide\s*=\s*false/, "opens a door (CanCollide = false)"],
  [/\.CanTouch\s*=\s*false/, "turns off a touch barrier (CanTouch = false)"],
  [/(?:HumanoidRootPart|RootPart|\bhrp|\broot|Character)[\w.:()"']*\.(?:CFrame|Position)\s*=(?!=)|:\s*(?:PivotTo|MoveTo|SetPrimaryPartCFrame)\s*\(/, "teleports the character"],
  [/TeleportService\s*:\s*Teleport\w*\s*\(/, "teleports the player to another place"],
  [/:\s*Clone\s*\(\s*\)[^\n]*\n?[^\n]*Backpack|\.Parent\s*=\s*[\w.]*Backpack/, "gives a tool"],
];

export interface ClientTrustOptions {
  /** Server scripts and modules to cross-check remotes against. Defaults to the non-client scripts in the same call. */
  server?: ScriptInput[];
}

/** Is this script's code run on a client? */
export function isClientCode(s: ScriptInput): boolean {
  const cls = classOf(s);
  if (cls === "LocalScript") return true;
  if (cls === "Script") return s.run_context === "Client";
  // client-side modules: they talk to LocalPlayer
  return cls === "ModuleScript" && /\bLocalPlayer\b/.test(lex(s.source ?? "").masked);
}

interface ServerHandler {
  path: string;
  remote: string;
  line: number;
  body: string;
}

function serverHandlers(server: ScriptInput[]): ServerHandler[] {
  const out: ServerHandler[] = [];
  for (const s of server) {
    if (!s.source) continue;
    try {
      const { handlers } = extractHandlers(s.source, { noFallback: true });
      for (const h of handlers) {
        if (h.kind === "Receipt") continue;
        out.push({ path: s.path, remote: remoteLeaf(h.remoteExpr), line: h.startLine, body: h.body });
      }
    } catch {
      // unparseable script: skip it, the remote audit reports its own problems
    }
  }
  return out;
}

/** Index of the `function` keyword whose body contains idx, or -1 for top level. */
function enclosingFunction(masked: string, idx: number): { start: number; end: number } {
  let best = { start: 0, end: masked.length };
  for (const m of masked.matchAll(/\bfunction\b/g)) {
    const at = m.index ?? 0;
    if (at >= idx) break;
    const end = matchBlockEnd(masked, at);
    if (end > idx) best = { start: at, end };
  }
  return best;
}

/**
 * The code that only runs when the check passes. Handles `if check then ... end`, `if not check then return end ...`
 * and checks stored in a variable first (`local owns = ...`, `local ok, owns = pcall(...)`).
 */
function gatedRegions(masked: string, gateIdx: number): [number, number][] {
  const lineStart = masked.lastIndexOf("\n", gateIdx - 1) + 1;
  const lineEnd = masked.indexOf("\n", gateIdx) === -1 ? masked.length : masked.indexOf("\n", gateIdx);
  const line = masked.slice(lineStart, lineEnd);
  const regions: [number, number][] = [];

  const fromIf = (ifIdx: number, cond: string) => {
    const end = matchBlockEnd(masked, ifIdx);
    const thenIdx = masked.indexOf("then", ifIdx);
    const block = masked.slice(thenIdx + 4, end - 3);
    const negated = /^\s*not\b/.test(cond) || /==\s*false|~=\s*true/.test(cond);
    if (negated && /^\s*(?:[^\n]*\n\s*){0,3}return\b/.test(block) && !/\belse(?:if)?\b/.test(block)) {
      // guard clause: what follows in the same function is the gated part
      regions.push([end, enclosingFunction(masked, ifIdx).end]);
    } else if (!negated) {
      regions.push([thenIdx + 4, end]);
    }
  };

  // the check is in an if condition on this line
  const ifM = /\b(?:if|elseif)\b([^\n]*?)\bthen\b/.exec(line);
  if (ifM && lineStart + ifM.index < gateIdx && gateIdx < lineStart + ifM.index + ifM[0].length) {
    const ifIdx = lineStart + ifM.index + (ifM[0].startsWith("elseif") ? 4 : 0);
    fromIf(ifIdx, ifM[1]);
    return regions;
  }
  // stored in variables: `local a, b = ...check...`, or `local ok, owns = pcall(function() return ...check... end)`
  let assign = /^\s*(?:local\s+)?([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*=/.exec(line);
  let stmtEnd = lineEnd;
  let stmtStart = lineStart;
  if (!assign) {
    const fn = enclosingFunction(masked, gateIdx);
    if (fn.start > 0) {
      const fnLineStart = masked.lastIndexOf("\n", fn.start - 1) + 1;
      const before = masked.slice(fnLineStart, fn.start);
      assign = /^\s*(?:local\s+)?([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*=\s*pcall\s*\(\s*$/.exec(before);
      stmtEnd = fn.end;
      stmtStart = fnLineStart;
    }
  }
  if (!assign) return regions;
  const vars = assign[1].split(",").map((v) => v.trim()).filter((v) => !/^(ok|success|_)$/.test(v));
  if (!vars.length) return regions;
  const vre = new RegExp(`\\b(?:${vars.map(escapeRe).join("|")})\\b`);
  const scope = enclosingFunction(masked, stmtStart);
  const after = masked.slice(stmtEnd, scope.end);
  for (const m of after.matchAll(/\b(if|elseif)\b([^\n]*?)\bthen\b/g)) {
    if (!vre.test(m[2])) continue;
    fromIf(stmtEnd + (m.index ?? 0) + (m[1] === "elseif" ? 4 : 0), m[2]);
  }
  return regions;
}

export function scanClientTrust(scripts: ScriptInput[], opts: ClientTrustOptions = {}): ScanResult {
  const findings: Finding[] = [];
  const client = scripts.filter(isClientCode);
  const server = opts.server ?? scripts.filter((s) => !isClientCode(s));
  const serverText = server.map((s) => lex(s.source ?? "").masked + "\n" + lex(s.source ?? "").clean).join("\n");
  const handlers = serverHandlers(server);
  const haveServer = server.some((s) => (s.source ?? "").trim().length > 0);
  const serverMovementChecks = /MovementGuard|Heartbeat[\s\S]{0,400}(?:Magnitude|Position)|GetPropertyChangedSignal\s*\(\s*["']WalkSpeed/.test(serverText);

  for (const s of client) {
    const src = s.source ?? "";
    if (!src.trim()) continue;
    const { clean, masked } = lex(src);
    const add = (f: Omit<Finding, "remote" | "file" | "source">, file = s.path) => findings.push({ ...f, remote: file, file, source: "static" });
    const reported = new Set<string>();

    // ---------- CLIENT_SIDE_GATE ----------
    for (const g of masked.matchAll(new RegExp(ANY_GATE.source, "g"))) {
      const idx = g.index ?? 0;
      const kind = GATES.find(([re]) => re.test(g[0]))![1];
      const gateLine = lineOf(clean, idx);
      for (const [a, b] of gatedRegions(masked, idx)) {
        const region = masked.slice(a, b);
        const regionClean = clean.slice(a, b);

        // a remote fired only after the client checked: the server must check again
        for (const r of region.matchAll(REMOTE_CALL)) {
          let expr = regionClean.slice(r.index ?? 0, (r.index ?? 0) + r[1].length);
          if (/^[A-Za-z_]\w*$/.test(expr)) {
            const def = new RegExp(`local\\s+${escapeRe(expr)}\\s*=\\s*([^\\n]+)`).exec(clean);
            if (def) expr = def[1].trim();
          }
          const name = remoteLeaf(expr);
          const key = `remote|${name}`;
          if (reported.has(key)) continue;
          reported.add(key);
          const matches = handlers.filter((h) => h.remote === name);
          const unchecked = matches.filter((h) => !SERVER_GATE[kind].test(h.body) && !ANY_GATE.test(h.body) && !SERVER_HELPER.test(h.body));
          const callLine = lineOf(clean, a + (r.index ?? 0));
          if (matches.length && !unchecked.length) continue; // the server checks it too
          if (unchecked.length) {
            for (const h of unchecked) {
              add({
                rule: "CLIENT_SIDE_GATE", severity: "high",
                title: `Server trusts the client's ${GATE_LABEL[kind]} check for \`${name}\``,
                detail: `${s.path} only fires \`${name}\` after checking ${GATE_LABEL[kind]} on the client (line ${gateLine}), but the server handler here never checks it. Exploiters skip the client check and fire \`${name}\` themselves, so everyone gets what the ${GATE_LABEL[kind]} is meant to unlock.`,
                line: h.line, evidence: clip(lineText(src, callLine)),
                fix: fixFor(kind, name),
              }, h.path);
            }
          } else {
            add({
              rule: "CLIENT_SIDE_GATE", severity: "medium",
              title: `\`${name}\` is fired after a client-only ${GATE_LABEL[kind]} check`,
              detail: `The ${GATE_LABEL[kind]} check on line ${gateLine} runs on the client, so exploiters skip it and fire \`${name}\` directly. ${haveServer ? `No server handler for \`${name}\` was found in the scripts given` : "The server scripts were not part of this scan"}, so RemoteGuard could not see whether the server checks again.`,
              line: callLine, evidence: clip(lineText(src, callLine)),
              fix: fixFor(kind, name),
            });
          }
        }

        // a world change done only on this client
        for (const [re, what] of WORLD_EFFECT) {
          const m = re.exec(region);
          if (!m) continue;
          const key = `world|${what}`;
          if (reported.has(key)) continue;
          reported.add(key);
          const line = lineOf(clean, a + (m.index ?? 0));
          const serverChecks = SERVER_GATE[kind].test(serverText) && kind !== "admin";
          add({
            rule: "CLIENT_SIDE_GATE", severity: serverChecks ? "low" : "medium",
            title: `${capFirst(GATE_LABEL[kind])} perk enforced only on the client: ${what}`,
            detail: `The ${GATE_LABEL[kind]} check on line ${gateLine} runs in client code, and what it unlocks (${what}) happens only for this player. An exploiter skips the check, or noclips and teleports past the barrier anyway, since each player's client moves their own character.${serverChecks ? " A server script does check this kind of ownership somewhere; make sure it guards what is behind this perk." : ""}`,
            line, evidence: clip(lineText(src, line)),
            fix: `Check ${GATE_LABEL[kind]} on the server for everything the perk grants: the server decides who gets VIP rewards, tools and areas. Keep the client-side door only as a visual. For areas, check on the server where VIP-only players stand (zone check) and move non-VIP players out, and run MovementGuard to stop noclip and teleports. CollisionGroups set by the server (VIP group can pass the door) make the door honest for normal players.`,
          });
        }
      }
    }

    // ---------- CLIENT_SIDE_ANTICHEAT ----------
    const kick = /:\s*Kick\s*\(/.exec(masked);
    const moveCheck = /\.(?:WalkSpeed|JumpPower|JumpHeight|HipHeight|AssemblyLinearVelocity|Velocity)(?:\.(?:Magnitude|Y|X|Z))?\s*[<>]=?|GetPropertyChangedSignal\s*\(\s*["'](?:WalkSpeed|JumpPower|JumpHeight|HipHeight)/.exec(clean);
    const reportRemote = /([A-Za-z_][\w.]*(?:\s*:\s*WaitForChild\s*\(\s*["'][^"']+["']\s*\))*(?:\.\w+)*)\s*:\s*FireServer\s*\(/.exec(clean);
    const reportsCheat = reportRemote && /ban|kick|cheat|exploit|detect|flag|report/i.test(reportRemote[1]);
    if (kick || (moveCheck && reportsCheat)) {
      const at = kick ? kick.index : moveCheck!.index;
      const line = lineOf(clean, at);
      add({
        rule: "CLIENT_SIDE_ANTICHEAT", severity: serverMovementChecks ? "low" : "medium",
        title: kick ? "Anti-cheat that kicks from the client" : "Speed/jump checks run on the client",
        detail: `${s.path} runs on the player's own machine. Exploiters delete or disable LocalScripts, hook their checks or spoof the values they read, so this catches nobody who knows what they are doing. ${serverMovementChecks ? "The server scripts do have movement checks." : "No server-side movement checks were found in the scripts given."}`,
        line, evidence: clip(lineText(src, line)),
        fix: "Do movement checks on the server: compare each character's position every few frames against its WalkSpeed, check upward speed, and raycast for walls. The MovementGuard module does this and sets players back instead of kicking. Never let a client report decide who gets kicked or banned.",
      });
    }

    // ---------- CLIENT_ONLY_CHANGE ----------
    const stat = /leaderstats[\w.:()"']*\.Value\s*[-+*/]?=(?!=)/.exec(clean);
    const tool = /:\s*Clone\s*\(\s*\)\s*\.Parent\s*=\s*[\w.:()"']*Backpack|\.Parent\s*=\s*[\w.:()"']*Backpack/.exec(clean);
    for (const [m, what, fix] of [
      [stat, "changes a leaderstat", "Change stats on the server only. If a client action should earn currency, fire a remote with what happened (not the amount) and let the server decide the reward."],
      [tool, "gives a tool by parenting it to the Backpack", "Give tools on the server: clone the server's copy into player.Backpack in a server Script, after checking the player may have it."],
    ] as const) {
      if (!m) continue;
      const line = lineOf(clean, m.index);
      add({
        rule: "CLIENT_ONLY_CHANGE", severity: "low",
        title: `Client script ${what}`,
        detail: `This runs on one player's client, so the change does not replicate: the server and other players never see it, it does not save, and server scripts that use it see the old value. Usually a bug; the "fix" that follows is often a remote that lets the client set the value, which is exploitable.`,
        line, evidence: clip(lineText(src, line)),
        fix,
      });
    }
  }
  return finish(findings, scripts.length);
}

function capFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function fixFor(kind: GateKind, remote: string): string {
  const check =
    kind === "gamepass" ? "MarketplaceService:UserOwnsGamePassAsync(player.UserId, PASS_ID) (in a pcall; cache the result per player)"
    : kind === "asset" ? "MarketplaceService:PlayerOwnsAsset(player, ASSET_ID) (in a pcall)"
    : kind === "group" ? "player:IsInGroup(GROUP_ID) or player:GetRankInGroup(GROUP_ID) >= MIN_RANK (in a pcall)"
    : kind === "premium" ? "player.MembershipType == Enum.MembershipType.Premium"
    : "a server-side admin list of UserIds (kept in ServerScriptService or ServerStorage)";
  return `In the server handler for \`${remote}\`, check ${check} before doing anything, and return if it fails. The client-side check can stay for showing or hiding UI.`;
}
