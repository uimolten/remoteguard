import { limiterCall } from "../config.js";
import { escapeRe, isIfExpression, matchBlockEnd } from "../luau/lex.js";
import { extractHandlers, remoteLeaf, selectHandlers, type Handler, type ModuleSource } from "../luau/handlers.js";
import { withImpact } from "./impact.js";
import { type Finding, SEVERITY_RANK, type Severity, sortFindings } from "../types.js";
import { analyzeParam, collectAliases, isEcon, stripServerValues, type ParamFacts, type TaintContext } from "./params.js";
import { bindArgs, bodyOf, type Call, callsIn, type Located, type Resolver, type SourceUnit } from "../luau/resolve.js";

const PLAYER_NAMES = /^(player|plr|p|client|sender|who|user|caller|plyr|ply|requester|source|localplayer|_|_player|firer|owner|pl|speaker|reporter|voter|buyer|seller|attacker|shooter|caster|giver|requestor|invoker|actor)$/i;

export interface HandlerReport {
  remote: string;
  kind: Handler["kind"];
  via: Handler["via"];
  file?: string;
  params: string[];
  startLine: number;
  facts: ParamFacts[];
  rateLimited: boolean;
  stateGuarded: boolean;
  mutates: { economy: boolean; inventory: boolean; health: boolean; http?: boolean; any: boolean };
}

export interface AuditResult {
  remote: string;
  handlers: HandlerReport[];
  findings: Finding[];
  summary: Record<Severity, number>;
}

function lineAt(h: Handler, rel?: number): number | undefined {
  return rel === undefined ? undefined : h.startLine + rel - 1;
}

const TIME_CALL = String.raw`(?:os\.clock|os\.time|tick|time|workspace:GetServerTimeNow|DateTime\.now)\s*\(`;
const LIMIT_WORDS = /\brates?\b|rate_?limit|[a-z]Rate(?![a-z])|\bRateLimit|throttl|cooldown|cool_down|\bcd\b|budget|last(?:Fire|Call|Use|Request|Time|Click|Claim|Action|Attack)|spam|limiter|\btokens\b|bucket/i;

/** Is a clock value compared with an earlier one (not just stored as a timestamp)? */
/** Pays something out: `coins += 5`, addCoins(...). Setting a label or spending does not. */
function directGain(body: string): boolean {
  return [...body.matchAll(/([A-Za-z_][\w.\[\]"']*)\s*\+=/g)].some((m) => isEcon(m[1])) ||
    [...body.matchAll(/([A-Za-z_][\w.\[\]"']*)\s*=\s*([^\n=][^\n]*)/g)].some((m) => isEcon(m[1]) && /\+/.test(m[2])) ||
    [...body.matchAll(/\b(?:add|give|grant|award|reward)(\w*)\s*\(/gi)].some((m) => isEcon(m[1]) || !m[1]);
}

function comparesTime(body: string): boolean {
  const vars = [...body.matchAll(new RegExp(`local\\s+([A-Za-z_]\\w*)\\s*(?::[^=\\n]+)?=\\s*${TIME_CALL}`, "g"))].map((m) => m[1]);
  const T = `(?:${[TIME_CALL + "\\s*\\)", ...vars.map((v) => `(?<![\\w.])${escapeRe(v)}(?!\\w)`)].join("|")})`;
  return new RegExp(`${T}\\s*(?:-|[<>])|(?:-|[<>]=?)\\s*\\(?\\s*${T}`).test(body);
}

function limits(body: string): boolean {
  return comparesTime(body) || LIMIT_WORDS.test(body);
}

function rateLimitEvidence(body: string, whole: string, player = "player", callees: string[] = []): { per: boolean; weak: boolean } {
  const own = limiterCall();
  if (own && new RegExp(`(?<![\\w.:])(?:${own})\\s*\\(`).test(body)) return { per: true, weak: false };
  if (limits(body)) return { per: true, weak: false };
  if (/\b\w*[Ll]imit\w*\s*:\s*(?:allow|check|consume|try)\w*\s*\(/.test(body)) return { per: true, weak: false };
  // a once-per-player guard: `if claimed[player.UserId] then return end` ... `claimed[player.UserId] = true`
  const key = `(?:tostring\\s*\\(\\s*)?(?:${escapeRe(player)}|player|plr|p)(?:\\.UserId)?\\s*\\)?`;
  for (const once of body.matchAll(new RegExp(`\\bif\\s+(?:not\\s+)?([\\w.]+)\\s*\\[\\s*${key}\\s*\\]`, "g"))) {
    if (new RegExp(`(?<![\\w.])${escapeRe(once[1])}\\s*\\[\\s*${key}\\s*\\]\\s*=\\s*(?:true|false|nil|os\\.|tick)`).test(body)) return { per: true, weak: false };
  }
  // a limiter defined elsewhere in the file and called from the body
  const helper = /\b([A-Za-z_]\w*)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = helper.exec(body))) {
    const n = escapeRe(m[1]);
    const def = new RegExp(`(?:function\\s+(?:[\\w.:]*)(?<![\\w])${n}\\s*\\(|\\b${n}\\s*=\\s*function\\s*\\()([\\s\\S]*?)\\bend\\b`).exec(whole);
    if (def && limits(def[1])) return { per: true, weak: false };
  }
  if (callees.some((c) => comparesTime(c))) return { per: true, weak: false };
  if (/debounce|busy|processing|inProgress|locked/i.test(body)) return { per: false, weak: true };
  return { per: false, weak: false };
}

/** Only the owner, admins or an allow-list get past the start of this handler. */
/** Does an admin check inside the handler protect the code at this line (`elseif action == "Admin" then if not isAdmin(player) then return end ...`)? */
function adminGatedAt(masked: string, clean: string, line: number): boolean {
  const target = masked.split("\n").slice(0, line).join("\n").length;
  for (const m of clean.matchAll(/\bif\b[^\n]*?\bthen\b/g)) {
    const at = m.index!;
    if (at >= target || masked[at] !== "i") continue;
    const end = matchBlockEnd(masked, at);
    if (end > target || !adminGated(clean.slice(at, end))) continue;
    // still inside the branch the check is in: no `end`, `else` or `elseif` closes it before the target
    let depth = 0;
    let open = true;
    for (const w of masked.slice(end, target).matchAll(/(?<![.:])\b(function|if|do|repeat|end|until|else|elseif)\b/g)) {
      if (w[1] === "end" || w[1] === "until") depth--;
      else if (w[1] === "else" || w[1] === "elseif") { if (depth === 0) open = false; }
      else if (!(w[1] === "if" && isIfExpression(masked, end + w.index!))) depth++;
      if (depth < 0) open = false;
      if (!open) break;
    }
    if (open) return true;
  }
  return false;
}

function adminGated(body: string): boolean {
  const who = /\bis_?(?:admin|owner|mod(?:erator)?|staff|dev(?:eloper)?|authorized\w*)\b|is\w*(?:Admin|Owner|Moderator|Staff|Developer|Authori[sz]ed)\w*|GetRankInGroup|GetRoleInGroup|CreatorId|\w*(?:[Aa]dmin|ADMIN|WHITELIST|ALLOWLIST|[Ww]hitelist|[Aa]llow[Ll]ist|[Dd]eveloper)\w*\s*\[|table\.find\s*\(\s*\w*(?:[Aa]dmin|ADMIN|WHITELIST|[Ww]hitelist|[Aa]llow)\w*/;
  // rejects everyone else: `if not isAdmin(player) then ... return`
  for (const m of body.matchAll(/\bif\b([^\n]*?)\bthen\b([\s\S]{0,400}?)\bend\b/g)) {
    if (who.test(m[1]) && /\bnot\b|~=|<|==\s*(?:nil|false)/.test(m[1]) && /\breturn\b/.test(m[2])) return true;
  }
  return false;
}

function stateGuardEvidence(body: string): boolean {
  const conds: string[] = [];
  const ifRe = /\b(?:if|elseif|while)\b([\s\S]*?)\bthen\b|\bassert\s*\(([^\n]*)/g;
  let m: RegExpExecArray | null;
  while ((m = ifRe.exec(body))) conds.push(m[1] ?? m[2] ?? "");
  const guard = /\b(phase|state|round|alive|isalive|health|inround|active|enabled|open|status|stage|unlocked|owns|owned|has\w*|can\w*|magnitude|distance|team|cooldown|busy|playing|equipped|ready|started|finished|claimed|locked|inprogress|ingame|gamestate|roundstate|alreadyhas|isowner|is\w+)\b/i;
  // locals that hold the caller's own objects (`local fish = player.Fish:FindFirstChild(name)`)
  const owned = new Set<string>();
  for (const m of body.matchAll(/local\s+([A-Za-z_]\w*)\s*=\s*(?:player|plr|p)\b[\w.]*\s*:\s*(?:FindFirstChild|WaitForChild)\w*\s*\(/g)) owned.add(m[1]);
  const ownedRe = owned.size ? new RegExp(`\\b(?:${[...owned].join("|")})\\b`) : undefined;
  return conds.some(
    (c) =>
      guard.test(c) ||
      /\.Value\s*[<>]=?|[<>]=?\s*[\w.]+\.Value|GetAttribute\s*\(/.test(c) ||
      [...c.matchAll(/([\w.\]["']+)\s*[<>]=?\s*([\w.\]["']+)/g)].some((x) => isEcon(x[1]) || isEcon(x[2])) ||
      (!!ownedRe && ownedRe.test(c)),
  );
}

function mutationFlags(body: string, masked: string, player = "player") {
  const lines = body.split("\n");
  // writes to a table made in this handler (building a reply) change nothing
  const localTables = new Set([...masked.matchAll(/local\s+([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*\{/g)].map((m) => m[1]));
  const economy = lines.some((l) => {
    const a = /(?<![=~<>])([-+*/]?=)(?!=)/.exec(l);
    if (a && !/^\s*local\b/.test(l)) {
      const lhs = l.slice(0, a.index).replace(/^.*\b(?:then|do|else)\b/, "");
      const root = /^\s*([A-Za-z_]\w*)/.exec(lhs)?.[1];
      if (!(root && localTables.has(root)) && (isEcon(lhs) || /leaderstats/i.test(l)) && /\.Value\b|\]|\.\w+/.test(lhs)) return true;
    }
    return /IncrementAsync|ProcessReceipt/.test(l) || (/UpdateAsync|SetAsync/.test(l) && isEcon(l.replace(/(?:Update|Set)Async/g, ""))) ||
      (/SetAttribute\s*\(/.test(l) && isEcon(l.split(",")[0].replace(/^.*SetAttribute/, "")));
  });
  // table.insert into a table created inside the handler (building a reply) is not a state change
  const inserts = [...masked.matchAll(/table\.insert\s*\(\s*([A-Za-z_][\w.]*)/g)].some((m) => !localTables.has(m[1]));
  const inventory = inserts || /:\s*Clone\s*\(|\.Parent\s*=(?!=)|:\s*Destroy\s*\(/.test(masked);
  // kicking the player who fired the remote (a trap remote, a failed check) helps nobody who spams it
  const kicksOther = [...masked.matchAll(/([A-Za-z_][\w.]*)\s*:\s*Kick\s*\(/g)].some((m) => m[1] !== player);
  // resetting your own character is something every player can do anyway
  masked = masked.split("\n").map((l) => (new RegExp(`^\\s*${escapeRe(player)}\\.Character\\b[\\w.:()]*\\.Health\\s*=\\s*0\\b`).test(l) ? "" : l)).join("\n");
  const health = kicksOther || /:\s*TakeDamage\s*\(|\.Health\s*[-+]?=(?!=)|:\s*BreakJoints\s*\(/.test(masked);
  // outside requests and messages broadcast to everyone are side effects worth limiting too
  const outward = /:\s*(?:PostAsync|GetAsync|RequestAsync|PublishAsync|FireAllClients)\s*\(/.test(masked);
  const http = /:\s*(?:PostAsync|GetAsync|RequestAsync)\s*\(|\.(?:PostAsync|GetAsync|RequestAsync)\s*,/.test(masked);
  return { economy, inventory, health, http, any: economy || inventory || health || outward || http };
}

interface Decrement {
  stat: string;
  line: number;
  text: string;
}

export function findDecrements(body: string): Decrement[] {
  const out: Decrement[] = [];
  const lines = body.split("\n");
  lines.forEach((l, i) => {
    let m = /([A-Za-z_][\w.[\]"']*?)\.Value\s*-=/.exec(l);
    if (!m) m = /([A-Za-z_][\w.[\]"']*?)\.Value\s*=\s*\1\.Value\s*-/.exec(l);
    if (m) {
      out.push({ stat: `${m[1]}.Value`, line: i + 1, text: l.trim() });
      return;
    }
    const e = /([A-Za-z_][\w.]*)\s*-=/.exec(l) ?? /([A-Za-z_][\w.]*)\s*=\s*\1\s*-/.exec(l);
    if (e && isEcon(e[1])) out.push({ stat: e[1], line: i + 1, text: l.trim() });
  });
  return out;
}

function hasAffordability(body: string, stat: string): boolean {
  const s = escapeRe(stat);
  const leaf = escapeRe(stat.replace(/\.Value$/, "").split(".").pop() ?? stat);
  return (
    new RegExp(`${s}\\s*[<>]=?`).test(body) ||
    new RegExp(`[<>]=?\\s*${s}`).test(body) ||
    new RegExp(`${leaf}(?:\\.Value)?\\s*[<>]=?`, "i").test(body) ||
    new RegExp(`[<>]=?\\s*[\\w.]*${leaf}(?:\\.Value)?`, "i").test(body) ||
    /canAfford|CanAfford|hasEnough|HasEnough|math\.max\s*\(\s*0/.test(body)
  );
}

const FIX = {
  type: (p: string, t: string) =>
    `Check the runtime type before using it: \`if typeof(${p}) ~= "${t}" then return end\`. Luau type annotations are erased at runtime and do not protect a remote.`,
  economy: (p: string) =>
    `Never take prices, amounts or rewards from the client. Look the value up on the server (e.g. \`local price = PRICES[itemId]\`) and let the client send only an id. If the client must choose an amount, validate \`typeof(${p}) == "number"\`, \`${p} == ${p}\` (NaN), integer, \`${p} > 0\`, an upper bound, and that the player can afford it.`,
  nan: (p: string) =>
    `Reject NaN and infinities before range checks: \`if typeof(${p}) ~= "number" or ${p} ~= ${p} or math.abs(${p}) == math.huge then return end\`, then clamp to a sane range. NaN fails every comparison, so \`if ${p} > 100 then return end\` lets NaN through.`,
  instance: (p: string, player: string) =>
    `Treat instances from the client as untrusted pointers. Verify \`typeof(${p}) == "Instance"\`, the expected class with \`:IsA()\`, that it belongs to the caller (e.g. \`${p}:IsDescendantOf(${player}.Character)\` or an Owner attribute equal to \`${player}.UserId\`), and range (Magnitude) for world objects. Prefer sending ids the server resolves itself.`,
  rate: (player: string) =>
    `Add a per-player limiter, e.g. \`local last = {}\` ... \`local now = os.clock(); if last[${player}] and now - last[${player}] < 0.2 then return end; last[${player}] = now\`, and clear the entry on PlayerRemoving.`,
  state: () =>
    `Check game state before acting: the round/phase, that the character is alive, that the player owns/has unlocked the thing, cooldowns, and distance to the object. The client can fire any remote at any time.`,
  afford: (stat: string) =>
    `Check the balance before subtracting: \`if ${stat} < cost then return end\`. Otherwise currency goes negative and the purchase is free.`,
  string: (p: string) =>
    `Check type and length: \`if typeof(${p}) ~= "string" or #${p} > 50 then return end\`. Filter user text with TextService before showing it to other players.`,
  table: (p: string) =>
    `Validate the table shape: \`typeof(${p}) == "table"\`, cap the number of entries (\`#${p} <= 20\`), validate every element and dedupe ids before acting on each one.`,
  code: () => `Remove it. Never pass client data to loadstring/require/getfenv. Map commands to a fixed table of server functions instead.`,
  player: (first: string) =>
    `The first argument of OnServerEvent/OnServerInvoke is always the Player who fired it. Rename \`${first}\` to \`player\` and add a parameter for the client data.`,
};

export function expectedType(f: ParamFacts): string {
  if (f.vector) return "Vector3";
  if (f.instancey) return "Instance";
  if (f.numeric) return "number";
  if (f.tabley && !f.stringy) return "table";
  if (f.stringy) return "string";
  return "number";
}

const RECEIPT_FIX = {
  product: (info: string) =>
    `Look the product up and only grant what it pays for: \`local grant = PRODUCTS[${info}.ProductId]; if not grant then return Enum.ProductPurchaseDecision.NotProcessedYet end\`.`,
  player: (info: string) =>
    `Find the buyer from the receipt: \`local player = Players:GetPlayerByUserId(${info}.PlayerId); if not player then return Enum.ProductPurchaseDecision.NotProcessedYet end\`. Never use another player, the first player in the server, or a value sent by a client.`,
  save: () =>
    "Grant, then save inside pcall (e.g. UpdateAsync on the player's data or a purchase-history store), and return `PurchaseGranted` only if the save succeeded; otherwise return `NotProcessedYet` so Roblox retries later.",
  purchaseId: (info: string) =>
    `Record \`${info}.PurchaseId\` (in the player's saved data or a purchase-history DataStore) and skip receipts you have already granted.`,
};

/** MarketplaceService.ProcessReceipt checks. The receipt comes from Roblox, so the issues are about granting correctly. */
function auditReceipt(h: Handler, remote: string, resolver?: Resolver): HandlerReport & { findings: Finding[] } {
  const findings: Finding[] = [];
  const add = (f: Omit<Finding, "remote" | "source">) =>
    findings.push({ ...f, title: say(f.title), detail: say(f.detail), fix: f.fix && say(f.fix), remote, source: "static", file: h.file });
  const info = h.params[0]?.name ?? "receiptInfo";
  const body = h.body;
  const mb = h.maskedBody;
  // helpers the callback calls (grantProduct(player, id), self:save(player)) count as part of it
  const reached = resolver ? reach(h, resolver, () => true) : [];
  const all = [body, ...reached.map((r) => r.clean)].join("\n");
  const allMasked = [mb, ...reached.map((r) => r.masked)].join("\n");
  const lines = body.split("\n");
  const lineOfIdx = (idx: number) => h.startLine + body.slice(0, idx).split("\n").length - 1;

  const bound = h.remoteExpr === "BindReceiptHandler";
  const api = bound ? "BindReceiptHandler" : "ProcessReceipt";
  // name the enum this callback really returns
  const say = (t: string) => (bound ? t.replace(/ProcessReceipt/g, api).replace(/Enum\.ProductPurchaseDecision/g, "Enum.ReceiptDecision").replace(/PurchaseGranted/g, "Processed") : t);
  const pays = /PurchaseGranted|ReceiptDecision\s*\.\s*Processed\b/.test(allMasked);
  if (pays && !/\.ProductId\b|\[\s*["']ProductId["']\s*\]/.test(all) && !h.productChecked) {
    add({
      rule: "RECEIPT_NO_PRODUCT_CHECK",
      severity: "high",
      title: "ProcessReceipt grants without checking which product was bought",
      detail: `The callback never reads \`${info}.ProductId\`, so every developer product (including your cheapest) grants the same reward.`,
      line: h.startLine,
      fix: RECEIPT_FIX.product(info),
    });
  }

  const resolved =
    /[Pp]layer(?:By|From)(?:User)?Id\s*\([^\n]*PlayerId/.test(all) ||
    /\.UserId\s*==\s*[\w.]*PlayerId|PlayerId\s*==\s*[\w.]*\.UserId/.test(all) ||
    // local userId = receiptInfo.PlayerId ... GetPlayerByUserId(userId)
    [...all.matchAll(/local\s+([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*(?:tostring\s*\(\s*)?[\w.]+\.PlayerId\b/g)].some((m) =>
      new RegExp(`GetPlayerByUserId\\s*\\(\\s*${m[1]}\\b|\\.UserId\\s*==\\s*${m[1]}\\b|(?<!\\w)${m[1]}\\s*==\\s*[\\w.]*\\.UserId`).test(all));
  if (pays && !resolved) {
    const other = lines.findIndex((l) => /GetPlayers\s*\(|LocalPlayer|FindFirstChild\s*\(\s*[^)]*Name|:GetPlayerFromCharacter/.test(l));
    add({
      rule: "RECEIPT_PLAYER_NOT_VERIFIED",
      severity: "high",
      title: "ProcessReceipt does not look up the buyer from the receipt",
      detail: `The buyer has to come from \`Players:GetPlayerByUserId(${info}.PlayerId)\`. ${other >= 0 ? `This callback picks a player another way (\`${lines[other].trim()}\`), so the purchase can go to the wrong player.` : "Without it the grant can go to the wrong player or error out."}`,
      line: other >= 0 ? h.startLine + other : h.startLine,
      evidence: other >= 0 ? lines[other].trim() : undefined,
      fix: RECEIPT_FIX.player(info),
    });
  }

  // an early `if alreadyGranted then return PurchaseGranted end` is the dedupe path: look at the last one
  const granted = Math.max(mb.lastIndexOf("PurchaseGranted"), [...mb.matchAll(/ReceiptDecision\s*\.\s*Processed\b/g)].pop()?.index ?? -1);
  if (granted >= 0) {
    const saveRe = /:\s*(?:SetAsync|UpdateAsync|IncrementAsync)\s*\(|[.:]\s*\w*[Ss]ave\w*\s*[(,]|\bsave\w*\s*[(,]|\b[Pp]rofiles?\w*(?:\[[^\]]*\])?\.Data\b/;
    let saveIdx = mb.search(saveRe);
    const viaHelper = saveIdx < 0 ? reached.find((r) => r.depth === 1 && saveRe.test(r.masked)) ?? reached.find((r) => saveRe.test(r.masked)) : undefined;
    if (viaHelper) saveIdx = mb.search(new RegExp(`\\b${escapeRe(viaHelper.via)}\\b`));
    const reasons: string[] = [];
    if (saveIdx < 0) reasons.push("Nothing is saved before `PurchaseGranted` is returned, so a crash or shutdown before the next autosave loses the purchase.");
    else if (saveIdx > granted) reasons.push("`PurchaseGranted` is returned before the save runs.");
    else if (/\b(?:task\.spawn|task\.defer|coroutine\.wrap|spawn|delay|task\.delay)\s*\(/.test(mb.slice(0, saveIdx).split("\n").slice(-3).join("\n")))
      reasons.push("The save runs in a separate thread (task.spawn/defer), so `PurchaseGranted` is returned before it finishes and even if it fails.");
    else if (!/\bpcall\s*\(|\btry\w*\s*\(|\bretry\w*\s*\(/i.test(allMasked) && !/\b[Pp]rofiles?\w*(?:\[[^\]]*\])?\.Data\b/.test(allMasked)) reasons.push("The save is not wrapped in pcall, so a DataStore error crashes the callback after the item was granted.");
    else if (!/\bNotProcessedYet\b/.test(allMasked)) reasons.push("The callback never returns `NotProcessedYet`, so a failed save is still reported to Roblox as granted.");
    if (reasons.length) {
      const gLine = lineOfIdx(granted);
      add({
        rule: "RECEIPT_GRANTED_BEFORE_SAVE",
        severity: "medium",
        title: "ProcessReceipt can report PurchaseGranted without a successful save",
        detail: reasons.join(" "),
        line: gLine,
        evidence: lines[gLine - h.startLine]?.trim(),
        fix: RECEIPT_FIX.save(),
      });
    }
  }

  if (pays && !/\.PurchaseId\b/.test(all)) {
    add({
      rule: "RECEIPT_NO_PURCHASE_ID_CHECK",
      severity: "low",
      title: "ProcessReceipt does not remember PurchaseId",
      detail: "Roblox can call ProcessReceipt again for the same purchase (for example after a server shutdown). Without a PurchaseId history the reward can be granted twice.",
      line: h.startLine,
      fix: RECEIPT_FIX.purchaseId(info),
    });
  }

  return {
    remote, kind: h.kind, via: h.via, file: h.file, params: h.params.map((p) => p.name), startLine: h.startLine,
    facts: [], rateLimited: false, stateGuarded: false,
    mutates: { economy: true, inventory: false, health: false, any: true },
    findings,
  };
}

/** A function the handler calls, directly or through another one. */
interface Reached {
  clean: string;
  masked: string;
  startLine: number;
  unit: SourceUnit;
  loc: Located;
  /** Name the handler itself used for the call that leads here. */
  via: string;
  depth: number;
}

/** Functions called from a handler whose source we have, up to three calls deep. */
function reach(h: Handler, resolver: Resolver, follow: (c: Call, depth: number) => boolean): Reached[] {
  const out: Reached[] = [];
  const seen = new Set<unknown>();
  const walk = (masked: string, unit: SourceUnit, depth: number, via?: string) => {
    if (depth > 3) return;
    for (const c of callsIn(masked)) {
      if (!follow(c, depth)) continue;
      const loc = resolver.resolve(c.name, unit);
      if (!loc || seen.has(loc.fn) || (loc.unit === h.unit && loc.fn.bodyStart === h.bodyStart)) continue;
      seen.add(loc.fn);
      const b = bodyOf(loc);
      const name = via ?? c.name.split(/[.:]/).pop()!;
      out.push({ ...b, unit: loc.unit, loc, via: name, depth });
      walk(b.masked, loc.unit, depth + 1, name);
    }
  };
  walk(h.maskedBody, h.unit, 1);
  return out;
}

/** One place a client value is used: the handler itself, or a function it was passed to. */
interface Frame {
  facts: ParamFacts;
  body: string;
  masked: string;
  startLine: number;
  file?: string;
  /** Name of the function, when it is not the handler. */
  fn?: string;
}

const returnCache = new WeakMap<object, Map<number, boolean>>();

function taintContext(resolver: Resolver | undefined, unit: SourceUnit, depth = 0): TaintContext {
  if (!resolver) return {};
  return {
    known: (fn) => !!resolver.resolve(fn, unit),
    returnsArg: (fn, arg) => {
      const loc = resolver.resolve(fn, unit);
      if (!loc) return undefined;
      let memo = returnCache.get(loc.fn);
      if (!memo) returnCache.set(loc.fn, (memo = new Map()));
      const idx = arg - (loc.fn.method && !fn.includes(":") ? 1 : 0);
      const known = memo.get(idx);
      if (known !== undefined) return known;
      memo.set(idx, false); // recursion guard
      const p = loc.fn.params[idx];
      let result = false;
      if (p && p.name !== "..." && depth < 3) {
        const b = bodyOf(loc);
        const inner = taintContext(resolver, loc.unit, depth + 1);
        const ids = new RegExp(`(?<![\\w.:])(?:${collectAliases(p.name, b.masked, undefined, undefined, inner).map(escapeRe).join("|")})(?![\\w])`);
        result = [...b.masked.matchAll(/\breturn\b([^\n]*)/g)].some((m) => ids.test(m[1]) && !/[=~]=|[<>]/.test(m[1]) && ids.test(stripServerValues(m[1], ids, inner)));
      }
      memo.set(idx, result);
      return result;
    },
  };
}

const idTest = (ids: string[]) => new RegExp(`(?<![\\w.:])(?:${ids.map(escapeRe).join("|")})(?![\\w])`);

/** In a callee, any parameter other than the first may carry client data. */
function fnParams(unit: SourceUnit, body: string): string[] {
  return unit.defs.find((d) => unit.clean.slice(d.bodyStart, d.bodyEnd) === body)?.params.slice(1).map((p) => p.name) ?? [];
}

/** Follow a client value from the handler into the functions it is passed to. */
function framesFor(h: Handler, name: string, annotation: string | undefined, player: string | undefined, resolver?: Resolver, clientNames?: string[]): Frame[] {
  const out: Frame[] = [];
  const seen = new Set<string>();
  const visit = (pn: string, ann: string | undefined, pl: string | undefined, body: string, masked: string, startLine: number, unit: SourceUnit, file: string | undefined, depth: number, fn?: string) => {
    const ctx = { ...taintContext(resolver, unit), clientNames: depth === 0 ? clientNames : fnParams(unit, body) };
    const facts = analyzeParam(pn, ann, body, masked, pl, ctx);
    out.push({ facts, body, masked, startLine, file, fn });
    if (!resolver || depth >= 3) return;
    const ids = idTest(facts.aliases);
    for (const c of callsIn(masked)) {
      if (!c.args.some((a) => ids.test(a))) continue;
      const loc = resolver.resolve(c.name, unit);
      if (!loc || (loc.unit === h.unit && loc.fn.bodyStart === h.bodyStart)) continue;
      const bound = bindArgs(c, loc.fn);
      const innerPlayer = pl ? bound.find((b) => b.arg === pl)?.param.name : undefined;
      for (const b of bound) {
        if (!ids.test(b.arg) || !ids.test(stripServerValues(b.arg, ids, ctx)) || /^function\b/.test(b.arg) || /[=~]=|[<>]/.test(b.arg)) continue;
        const key = `${loc.unit.file}:${loc.fn.fnStart}:${b.param.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const inner = bodyOf(loc);
        visit(b.param.name, b.param.annotation, innerPlayer, inner.clean, inner.masked, inner.startLine, loc.unit, loc.unit.file ?? h.file, depth + 1, loc.fn.name);
      }
    }
  };
  visit(name, annotation, player, h.body, h.maskedBody, h.startLine, h.unit, h.file, 0);
  return out;
}

const CHECK_KEYS = ["typeChecked", "coerced", "nanChecked", "lowerBound", "upperBound", "lengthChecked", "ownershipChecked", "proximityChecked", "whitelisted", "textFiltered", "urlSafe"] as const;

/** A check anywhere along the way protects every use of the value. */
function mergeChecks(frames: Frame[]): Frame[] {
  const merged: Partial<ParamFacts> = {};
  for (const k of CHECK_KEYS) if (frames.some((f) => f.facts[k])) merged[k] = true;
  // `textFiltered`/kinds that come from "this isn't text" in the handler hold in the callee too
  return frames.map((f) => ({ ...f, facts: { ...f.facts, ...merged, name: frames[0].facts.name } }));
}

export function auditHandler(h: Handler, remote: string, wholeClean: string, resolver?: Resolver): HandlerReport & { findings: Finding[] } {
  if (h.kind === "Receipt") return auditReceipt(h, remote, resolver);
  const findings: Finding[] = [];
  const add = (f: Omit<Finding, "remote" | "source">) => findings.push({ ...f, remote, source: "static", file: h.file });

  const params = h.params.map((p) => p.name);
  const first = h.params[0];
  let playerName: string | undefined = first?.name;
  let dataParams = h.params.slice(1);

  if (first && first.name !== "..." && !PLAYER_NAMES.test(first.name) && !/player|plr/i.test(first.name) && h.kind !== "Unknown") {
    add({
      rule: "MISSING_PLAYER_PARAM",
      severity: "medium",
      title: `First handler parameter \`${first.name}\` is actually the Player`,
      detail: `Roblox always passes the firing Player as the first argument on the server. \`${first.name}\` holds a Player object, so the handler is not reading the data the client sent and may index the Player with client-controlled assumptions.`,
      param: first.name,
      line: h.startLine,
      fix: FIX.player(first.name),
    });
  }
  if (h.kind === "Unknown" && first && !PLAYER_NAMES.test(first.name) && !/player|plr/i.test(first.name)) {
    // bare function: assume it may not be a direct handler; audit every parameter
    dataParams = h.params;
    playerName = undefined;
  }

  const tracked = dataParams
    .filter((p) => p.name !== "...")
    .map((p) => mergeChecks(framesFor(h, p.name, p.annotation, playerName, resolver, dataParams.map((x) => x.name))));
  const facts = tracked.map((frames) => frames[0].facts);
  const pl = playerName ?? "player";
  const clientIds = idTest([pl, ...facts.flatMap((f) => f.aliases)]);
  const reached = resolver ? reach(h, resolver, (c, depth) => depth > 1 || c.args.some((a) => clientIds.test(a)) || c.args.length === 0) : [];
  const acting = [{ clean: h.body, masked: h.maskedBody, player: pl }, ...reached.map((r) => ({ clean: r.clean, masked: r.masked, player: pl }))];
  const flags = acting.map((b) => mutationFlags(b.clean, b.masked, b.player));
  const mutates = {
    economy: flags.some((x) => x.economy), inventory: flags.some((x) => x.inventory), health: flags.some((x) => x.health),
    http: flags.some((x) => x.http), any: flags.some((x) => x.any),
  };
  const gated = adminGated(h.body);
  const anyCall = resolver ? reach(h, resolver, (_c, depth) => depth <= 2) : [];
  const rate = rateLimitEvidence(h.body, wholeClean, pl, [h.wrapperBody ?? "", ...anyCall.map((r) => r.clean)]);

  for (const frames of tracked) {
   const reported = new Set<string>();
   for (const [depthIndex, frame] of frames.entries()) {
    const f = frame.facts;
    const inHandler = depthIndex === 0;
    const where = frame;
    const lineAt = (_h: Handler, rel?: number) => (rel === undefined ? undefined : where.startLine + rel - 1);
    const add = (x: Omit<Finding, "remote" | "source">) => {
      if (reported.has(x.rule)) return;
      reported.add(x.rule);
      if ((gated || (inHandler && x.line !== undefined && adminGatedAt(h.maskedBody, h.body, x.line - h.startLine + 1))) && x.rule !== "CODE_EXECUTION" && SEVERITY_RANK[x.severity] > SEVERITY_RANK.low)
        x = { ...x, severity: "low", detail: `${x.detail} Only admins get past the check before this line, so this needs a mistake (or a stolen account) on their side.` };
      findings.push({
        ...x, remote, source: "static", file: where.file,
        detail: inHandler ? x.detail : `${x.detail} (The value reaches this line through \`${where.fn}\`, called from the handler.)`,
      });
    };
    if (!f.used) continue;
    const t = expectedType(f);

    if (f.codeExecLine !== undefined && f.codeExecChild) {
      add({
        rule: "CODE_EXECUTION",
        severity: "medium",
        title: `Client picks which module the server requires: \`${f.name}\``,
        detail: `\`${f.codeExecText}\` requires a ModuleScript inside an object the client chose. A client can only point at objects that already exist on the server, but it can point at any of them, so the server may run a module (or use a config) that was never meant for this player.`,
        param: f.name,
        line: lineAt(h, f.codeExecLine),
        evidence: f.codeExecText,
        fix: `Let the client send an id, check it against what the player owns, and require the module from a fixed server-side folder.`,
      });
    } else if (f.codeExecLine !== undefined) {
      add({
        rule: "CODE_EXECUTION",
        severity: "critical",
        title: `Client argument \`${f.name}\` reaches code execution`,
        detail: `\`${f.name}\` is passed to loadstring/require/getfenv. Any client that can fire this remote can run arbitrary server code.`,
        param: f.name,
        line: lineAt(h, f.codeExecLine),
        evidence: f.codeExecText,
        fix: FIX.code(),
      });
    }

    // ---- type checks ----
    if (inHandler && !f.typeChecked) {
      const dangerous = frames.some(({ facts: x }) =>
        x.economySinkLine !== undefined || x.instanceMutationLine !== undefined || x.numericSinkLine !== undefined ||
        x.tableIterLine !== undefined || x.codeExecLine !== undefined || x.loopBoundLine !== undefined);
      add({
        rule: "MISSING_TYPE_CHECK",
        // with nothing at stake a wrong type only stops this one call with an error
        severity: gated ? "low" : dangerous ? "high" : mutates.any || !resolver ? "medium" : "low",
        title: `No runtime type check on \`${f.name}\``,
        detail:
          `\`${f.name}\` is used as a ${t} but its type is never checked with typeof/IsA.` +
          (f.annotation ? ` The annotation \`: ${f.annotation}\` is only for the type checker; a client can still send a string, table, nil or NaN.` : "") +
          ` Wrong types can error the handler mid-way (leaving half-applied state) or slip through comparisons.`,
        param: f.name,
        line: h.startLine,
        fix: FIX.type(f.name, t),
      });
    }

    // ---- trusting client values for economy / damage ----
    if (f.economySinkLine !== undefined) {
      let sev: Severity;
      let why: string;
      if (!f.lowerBound && !f.upperBound) {
        sev = "critical";
        why = "There is no range check, so huge, negative or NaN values go straight into the stat.";
      } else if (!f.lowerBound) {
        sev = "critical";
        why = "There is an upper bound but no lower bound, so a negative value reverses the operation (e.g. paying -1e9 gives money).";
      } else if (f.economyComputed && !f.nanChecked) {
        sev = "low";
        why = "The amount is worked out by your own function from a checked client value. Make sure it can't return a negative number or NaN.";
      } else if (!f.nanChecked) {
        sev = "high";
        why = "The range check can be bypassed with NaN (every comparison with NaN is false), which poisons the stat.";
      } else {
        sev = "low";
        why = "The value is bounded and NaN-checked, but the client still chooses it. Confirm that any amount in range is acceptable.";
      }
      add({
        rule: "TRUSTED_CLIENT_VALUE",
        severity: sev,
        title: `Client controls a value written to player stats: \`${f.name}\``,
        detail: `The client-sent \`${f.name}\` flows into currency/stat/damage state. ${why}`,
        param: f.name,
        line: lineAt(h, f.economySinkLine),
        evidence: f.economySinkText,
        fix: FIX.economy(f.name),
      });
    }

    // ---- client-passed instances ----
    if (f.instancey && !f.whitelisted) {
      if (f.instanceMutationLine !== undefined && !f.ownershipChecked) {
        add({
          rule: "CLIENT_INSTANCE_TRUST",
          // removing one named child (`part:FindFirstChild("Rope")`) reaches far less than changing the object itself
          severity: f.instanceMutationChild ? "medium" : f.proximityChecked ? "high" : "critical",
          title: `Handler modifies an Instance chosen by the client: \`${f.name}\``,
          detail:
            `The client decides which object \`${f.name}\` points to, and the handler changes or destroys it without checking that the caller owns it.` +
            ` An exploiter can pass another player's character, plot, tool or a core object.` +
            (f.proximityChecked ? " A distance check exists, but nearby objects owned by other players are still reachable." : ""),
          param: f.name,
          line: lineAt(h, f.instanceMutationLine),
          evidence: f.instanceMutationText,
          fix: FIX.instance(f.name, pl),
        });
      } else if (inHandler && frames.every((x) => x.facts.instanceMutationLine === undefined) && !f.ownershipChecked && !f.typeChecked) {
        add({
          rule: "CLIENT_INSTANCE_TRUST",
          severity: "medium",
          title: `Handler reads an unchecked Instance from the client: \`${f.name}\``,
          detail: `\`${f.name}\` is used as an Instance without a typeof/IsA or ownership check. Reading another player's object can leak state or feed later logic the wrong target.`,
          param: f.name,
          line: lineAt(h, f.instanceReadLine),
          fix: FIX.instance(f.name, pl),
        });
      }
    }

    // ---- distance: acting on a world target with no server-side reach check ----
    if (f.instancey && f.instanceMutationLine !== undefined && !f.proximityChecked && !f.whitelisted) {
      const combat = /:\s*TakeDamage\s*\(|\.Health\s*[-+]?=|:\s*BreakJoints\s*\(/.test(where.masked) ||
        /^(target|victim|enemy|npc|mob|monster|hit|hitpart|opponent)$/i.test(f.name);
      const reachable = /^(door|chest|lever|button|pickup|drop|crate|ore|tree|rock|node|resource|interactable|prompt|coin|gem|orb|collectible|loot|token|reward)s?$/i.test(f.name) ||
        // any world object the handler uses up (Destroy / reparent) while paying the player
        (/:\s*Destroy\s*\(|\.Parent\s*=/.test(f.instanceMutationText ?? "") && mutates.economy);
      if (combat || reachable) {
        add({
          rule: "MISSING_DISTANCE_CHECK",
          severity: combat ? "high" : "medium",
          title: `No server-side distance check on \`${f.name}\``,
          detail: `The handler ${combat ? "damages" : "uses"} the object in \`${f.name}\` without checking how far it is from the player's character, so an exploiter can ${combat ? "hit anyone on the map (kill aura)" : "use it from anywhere on the map"}.`,
          param: f.name,
          line: lineAt(h, f.instanceMutationLine),
          evidence: f.instanceMutationText,
          fix: `Check reach on the server: \`RemoteValidator.${combat ? "canTarget" : "near"}(${f.name}, ${pl}, MAX_REACH)\` or \`(${f.name}.Position - ${pl}.Character.HumanoidRootPart.Position).Magnitude <= MAX_REACH\`.`,
        });
      }
    }

    // ---- the client moves its own character (teleport anywhere) ----
    const teleport = f.positionSinkLine !== undefined && !f.whitelisted && !f.proximityChecked && !(f.upperBound && f.vector);
    if (teleport) {
      add({
        rule: "CLIENT_SETS_POSITION",
        severity: "high",
        title: `Client chooses where its character goes: \`${f.name}\``,
        detail: `\`${f.positionSinkText}\` moves the player's character to a position the client sent, with no check of how far it is from where they are. An exploiter can teleport anywhere: past obby stages and walls, into VIP rooms, onto other players' plots, out of the map.`,
        param: f.name,
        line: lineAt(h, f.positionSinkLine),
        evidence: f.positionSinkText,
        fix: `Let the client send a choice (a checkpoint or destination id) and look the position up on the server, e.g. \`local cf = CHECKPOINTS[id]\`. If it must send a position, check \`RemoteValidator.cframe(${f.name})\` and that it is within a short distance of the character's current position.`,
      });
    }

    // ---- numbers: NaN / inf / range ----
    if (f.numeric && f.economySinkLine === undefined && !f.whitelisted && !(teleport && (f.numericSinkLine === undefined || f.numericSinkLine === f.positionSinkLine))) {
      const sink = f.numericSinkLine ?? f.loopBoundLine;
      if (!f.lowerBound && !f.upperBound && (sink !== undefined || inHandler)) {
        add({
          rule: "MISSING_NUMERIC_VALIDATION",
          severity: sink !== undefined ? "high" : "medium",
          title: `No NaN/infinity/range check on number \`${f.name}\``,
          detail:
            `\`${f.name}\` is used as a ${f.vector ? "vector" : "number"} with no bounds.` +
            (f.loopBoundLine !== undefined ? " It is a loop bound, so a huge value freezes the server." : "") +
            (f.numericSinkLine !== undefined ? ` It reaches \`${f.numericSinkText}\`, so NaN/huge values corrupt game state (speed, position, damage, waits).` : ""),
          param: f.name,
          line: lineAt(h, sink) ?? h.startLine,
          evidence: f.numericSinkText,
          fix: FIX.nan(f.name),
        });
      } else if (!f.nanChecked && sink !== undefined) {
        add({
          rule: "MISSING_NUMERIC_VALIDATION",
          severity: "medium",
          title: `Range check on \`${f.name}\` can be bypassed with NaN`,
          detail: `\`${f.name}\` is compared against bounds but never checked for NaN. NaN makes every comparison false, so it passes "reject if out of range" checks and reaches \`${f.numericSinkText ?? "game state"}\`.`,
          param: f.name,
          line: lineAt(h, sink),
          evidence: f.numericSinkText,
          fix: FIX.nan(f.name),
        });
      }
    }

    // ---- the client picks which function runs or which field changes ----
    if (f.memberCallLine !== undefined) {
      add({
        rule: "CLIENT_CHOSEN_MEMBER",
        severity: f.memberCallOpen ? "high" : "medium",
        title: `Client picks which server function runs: \`${f.name}\``,
        detail: `\`${f.memberCallText}\` calls whatever function has the name the client sent. Every function in that table can be reached this way, including ones added later or meant only for the server.`,
        param: f.name,
        line: lineAt(h, f.memberCallLine),
        evidence: f.memberCallText,
        fix: `Keep a small table with only the actions clients may use (\`local ACTIONS = { equip = equip, sell = sell }\`), look the name up there, and return if it isn't in it.`,
      });
    }
    if (f.memberWriteLine !== undefined) {
      add({
        rule: "CLIENT_CHOSEN_MEMBER",
        severity: f.memberWriteSettings ? "medium" : "critical",
        title: `Client picks which ${f.memberWriteSettings ? "setting" : "stat or data field"} is changed: \`${f.name}\``,
        detail: f.memberWriteSettings
          ? `\`${f.memberWriteText}\` writes to any key the client names. Exploiters can fill it with junk keys that are then saved.`
          : `\`${f.memberWriteText}\` changes whatever field the client names. An exploiter sends the name of your currency, level or admin flag.`,
        param: f.name,
        line: lineAt(h, f.memberWriteLine),
        evidence: f.memberWriteText,
        fix: `Only accept names from a fixed list: \`local ALLOWED = { Music = true, Shadows = true }; if not ALLOWED[${f.name}] then return end\`. Never let that list contain currency, levels or permissions.`,
      });
    }

    // ---- DataStores ----
    if (f.dataStoreKeyLine !== undefined && !f.whitelisted) {
      add({
        rule: "CLIENT_DATASTORE_WRITE",
        severity: "critical",
        title: `Client value \`${f.name}\` picks the DataStore key`,
        detail: `\`${f.name}\` is part of the key in \`${f.dataStoreKeyText}\`. The client decides whose save is read or written, so it can overwrite another player's data.`,
        param: f.name,
        line: lineAt(h, f.dataStoreKeyLine),
        evidence: f.dataStoreKeyText,
        fix: `Build keys only from server data, e.g. \`"player_" .. ${pl}.UserId\`. Never put a client argument in a DataStore key.`,
      });
    }
    if (f.dataStoreValueLine !== undefined && !(f.typeChecked && (f.lengthChecked || (f.lowerBound && f.upperBound && f.nanChecked)))) {
      const money = f.numeric || isEcon(f.name);
      add({
        rule: "CLIENT_DATASTORE_WRITE",
        severity: money && !f.typeChecked ? "critical" : f.typeChecked ? "medium" : "high",
        title: `Client value \`${f.name}\` is saved to a DataStore as-is`,
        detail: `\`${f.dataStoreValueText}\` saves what the client sent${f.typeChecked ? " after only a type check" : " without validating it"}. Bad values (huge numbers, NaN, giant or nested tables) become permanent and load every time the player joins.`,
        param: f.name,
        line: lineAt(h, f.dataStoreValueLine),
        evidence: f.dataStoreValueText,
        fix: money
          ? `Don't save client-sent amounts. Keep the balance on the server, change it with server-decided values, and save the server's copy.`
          : FIX.table(f.name),
      });
    }

    // ---- strings ----
    if (f.stringy && !f.lengthChecked && f.stringSinkLine !== undefined) {
      add({
        rule: "UNBOUNDED_STRING",
        severity: "medium",
        title: `Unbounded client string \`${f.name}\` reaches ${/SetAsync|UpdateAsync/.test(f.stringSinkText ?? "") ? "a DataStore" : "replicated/visible state"}`,
        detail: `\`${f.name}\` has no length check before \`${f.stringSinkText}\`. A 100k-character string can bloat replication, DataStore entries or logs, and unfiltered text shown to others breaks Roblox text-filtering rules.`,
        param: f.name,
        line: lineAt(h, f.stringSinkLine),
        evidence: f.stringSinkText,
        fix: FIX.string(f.name),
      });
    }

    // ---- text shown to other players must be filtered ----
    if (f.textDisplayLine !== undefined && !f.textFiltered && !f.whitelisted && !f.instancey && !f.vector && (f.stringy || !f.numeric)) {
      add({
        rule: "TEXT_NOT_FILTERED",
        severity: "high",
        title: `Player text \`${f.name}\` is shown to others without filtering`,
        detail: `\`${f.textDisplayText}\` shows text a player typed to other players without TextService filtering. Roblox requires filtering for all player-written text that others can see (pet names, signs, nametags, custom chat), and removes games that don't filter until filtering is added.`,
        param: f.name,
        line: lineAt(h, f.textDisplayLine),
        evidence: f.textDisplayText,
        fix: `Filter on the server before showing it: \`local result = TextService:FilterStringAsync(${f.name}, ${pl}.UserId)\` then \`result:GetNonChatStringForBroadcastAsync()\` (in a pcall; show nothing if it fails). \`SafeText.forBroadcast(${f.name}, ${pl})\` does this for you. Refilter saved text when you load it.`,
      });
    }

    // ---- client data in HTTP requests ----
    if (f.httpUrlLine !== undefined && !f.whitelisted && !(f.urlSafe && !f.httpUrlWhole)) {
      add({
        rule: "CLIENT_TO_HTTP",
        severity: f.httpUrlWhole ? "critical" : "high",
        title: f.httpUrlWhole ? `Client chooses the URL the server requests: \`${f.name}\`` : `Client value \`${f.name}\` is put into a request URL`,
        detail: f.httpUrlWhole
          ? `\`${f.httpText}\` makes your server send an HTTP request to a URL the client picked. Exploiters can use your game to hit any web address (spam, abuse of your API keys and headers, attacks that get traced to your game).`
          : `\`${f.httpText}\` builds a request URL from client text. Unescaped input can change the path or query (extra parameters, other endpoints of the same API).`,
        param: f.name,
        line: lineAt(h, f.httpUrlLine),
        evidence: f.httpText,
        fix: f.httpUrlWhole
          ? `Never request a client-provided URL. Keep the URLs on the server and let the client pick from a fixed list by id.`
          : `Whitelist the value (e.g. \`RemoteValidator.oneOf\`) or escape it with \`HttpService:UrlEncode(${f.name})\`, and rate-limit the remote.`,
      });
    } else if (f.httpBodyLine !== undefined && f.httpUrlLine === undefined && !f.whitelisted && !(f.lengthChecked && rate.per)) {
      add({
        rule: "CLIENT_TO_HTTP",
        severity: "medium",
        title: `Client text \`${f.name}\` is forwarded to an outside web service`,
        detail: `\`${f.httpText}\` sends what the client typed to a web service (often a Discord webhook). Exploiters can spam it from a loop: Discord rate-limits or deletes the webhook, and anything they write is posted under your game's name. HttpService also has a per-server request limit that spam uses up.`,
        param: f.name,
        line: lineAt(h, f.httpBodyLine),
        evidence: f.httpText,
        fix: `Rate-limit per player (RateLimiter), cap the length (RemoteValidator.string), and send server-built messages rather than raw client text. For Discord, use a relay/proxy with its own limits.`,
      });
    }

    // ---- tables ----
    if (f.tabley && (f.tableIterLine !== undefined || f.tableStoreLine !== undefined) && !f.lengthChecked) {
      add({
        rule: "UNBOUNDED_TABLE",
        severity: f.tableStoreLine !== undefined || f.economySinkLine !== undefined || where.body.match(/\.Value\s*[-+]=|\.Value\s*=/) ? "high" : "medium",
        title: `Client table \`${f.name}\` is ${f.tableStoreLine !== undefined ? "stored" : "iterated"} without a size/shape check`,
        detail: `The handler ${f.tableStoreLine !== undefined ? "stores the client's table directly" : "loops over the client's table"} with no entry cap or dedupe. Repeated ids (e.g. selling the same item 100 times in one call), huge tables and wrong element types all go through.`,
        param: f.name,
        line: lineAt(h, f.tableIterLine ?? f.tableStoreLine),
        fix: FIX.table(f.name),
      });
    }
   }
  }

  // ---- handler-level checks ----
  const stateGuarded = acting.some((b) => stateGuardEvidence(b.clean));

  if (!rate.per) {
    // A read-only RemoteFunction only costs a server thread per call: worth noting, not a medium risk.
    // Spamming a purchase that checks the balance only spends the player's own money; spamming a reward pays out.
    const spends = acting.some((b) => findDecrements(b.clean).some((d) => hasAffordability(b.clean, d.stat)));
    const sev: Severity = gated ? "low"
      : mutates.health ? "high"
      : mutates.economy ? (spends && !tracked.some((t) => t.some((x) => x.facts.economySinkLine !== undefined)) ? "low" : !acting.slice(0, 2).some((b) => directGain(b.clean)) || acting.some((b) => stateGuardEvidence(b.clean)) ? "medium" : "high")
      : mutates.any ? "medium" : "low";
    add({
      rule: "NO_RATE_LIMIT",
      severity: rate.weak ? (sev === "high" ? "medium" : "low") : sev,
      title: rate.weak ? "Only a global debounce, no per-player rate limit" : "No per-player rate limit",
      detail: rate.weak
        ? "The handler uses a shared debounce flag. One player can hold it to block everyone else, and it does not cap how often each player fires."
        : `Nothing limits how often a player can fire this remote.${mutates.economy && sev !== "low" ? " Each call changes currency/stats, so an auto-clicker or exploit loop multiplies rewards." : ""}${h.kind === "Function" ? " RemoteFunctions also tie up a server thread per call." : ""}`,
      line: h.startLine,
      fix: FIX.rate(pl),
    });
  }

  const bodies = [{ clean: h.body, startLine: h.startLine, file: h.file }, ...reached.map((r) => ({ clean: r.clean, startLine: r.startLine, file: r.unit.file ?? h.file }))];
  for (const b of bodies) {
    for (const d of findDecrements(b.clean)) {
      if (bodies.some((x) => hasAffordability(x.clean, d.stat))) continue;
      findings.push({
        rule: "MISSING_AFFORDABILITY_CHECK",
        severity: "high",
        title: `Subtracts from \`${d.stat}\` without checking the balance`,
        detail: `\`${d.text}\` runs without first checking that the player has enough. Balances go negative and purchases or upgrades become free.`,
        line: b.startLine + d.line - 1,
        evidence: d.text,
        fix: FIX.afford(d.stat),
        remote, source: "static", file: b.file,
      });
    }
  }

  if ((mutates.economy || mutates.health || mutates.inventory) && !stateGuarded && !gated) {
    add({
      rule: "NO_STATE_CHECK",
      severity: "medium",
      title: "Acts without checking game state",
      detail: "The handler changes stats, inventory or health but never checks the round/phase, whether the player is alive or owns the thing, cooldowns, or distance. Clients can fire it at any moment, including from menus, after death, or between rounds.",
      line: h.startLine,
      fix: FIX.state(),
    });
  }

  return {
    remote,
    kind: h.kind,
    via: h.via,
    file: h.file,
    params,
    startLine: h.startLine,
    facts,
    rateLimited: rate.per,
    stateGuarded,
    mutates,
    findings,
  };
}

function summarize(findings: Finding[]): Record<Severity, number> {
  const summary: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) summary[f.severity]++;
  return summary;
}

export function auditRemote(handlerCode: string, remoteName: string, modules?: ModuleSource[]): AuditResult {
  const extracted = extractHandlers(handlerCode, { modules });
  const handlers = selectHandlers(extracted, remoteName);
  const reports = handlers.map((h) => auditHandler(h, remoteName, extracted.clean, extracted.resolver));
  const findings = withImpact(sortFindings(reports.flatMap((r) => r.findings)));
  return {
    remote: remoteName,
    handlers: reports.map(({ findings: _f, ...rest }) => rest),
    findings,
    summary: summarize(findings),
  };
}

export interface SourceAudit {
  handlers: (HandlerReport & { remoteExpr: string })[];
  findings: Finding[];
  summary: Record<Severity, number>;
}

/**
 * Audit every remote handler in one file (no fallback to "the first function"):
 * used by the folder scanner. Each finding is named after its remote.
 */
export function auditSource(code: string, file: string, modules?: ModuleSource[]): SourceAudit {
  const extracted = extractHandlers(code, { modules, noFallback: true });
  const reports = extracted.handlers.map((h) => {
    const remote = h.kind === "Receipt" ? h.remoteExpr : remoteLeaf(h.remoteExpr) || "unknown";
    const r = auditHandler(h, remote, extracted.clean, extracted.resolver);
    const fileOf = h.file ?? file;
    return { ...r, file: fileOf, remoteExpr: h.remoteExpr, findings: r.findings.map((f) => ({ ...f, file: f.file ?? fileOf })) };
  });
  const findings = withImpact(sortFindings(reports.flatMap((r) => r.findings)));
  return { handlers: reports.map(({ findings: _f, ...rest }) => rest), findings, summary: summarize(findings) };
}
