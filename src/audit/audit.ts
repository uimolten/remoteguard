import { escapeRe } from "../luau/lex.js";
import { extractHandlers, remoteLeaf, selectHandlers, type Handler, type ModuleSource } from "../luau/handlers.js";
import { withImpact } from "./impact.js";
import { type Finding, type Severity, sortFindings } from "../types.js";
import { analyzeParam, ECON_WORDS, type ParamFacts } from "./params.js";

const PLAYER_NAMES = /^(player|plr|p|client|sender|who|user|caller|plyr|ply|requester|source|localplayer|_|_player|firer|owner|pl|speaker|reporter|voter|buyer|seller|attacker|shooter|caster|giver|requestor|invoker|actor)$/i;
const ECON_RE = new RegExp(`(${ECON_WORDS})`, "i");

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

function rateLimitEvidence(body: string, whole: string): { per: boolean; weak: boolean } {
  const timeFn = /os\.clock\s*\(|\btick\s*\(\s*\)|\btime\s*\(\s*\)|GetServerTimeNow|os\.time\s*\(|DateTime\.now/;
  const words = /rate|throttl|cooldown|cool_down|budget|lastFire|lastCall|lastUse|lastRequest|lastTime|spam|limiter|Limiter|tokens|bucket/i;
  if (timeFn.test(body) || words.test(body)) return { per: true, weak: false };
  // a limiter object (`signLimit:allow(player)`) or a once-per-player guard (`if sent[player.UserId] then return end`)
  if (/\b\w*[Ll]imit\w*\s*:\s*(?:allow|check|consume|try)\w*\s*\(/.test(body)) return { per: true, weak: false };
  const once = /\bif\s+(\w+)\s*\[\s*(?:player|plr|p)(?:\.UserId)?\s*\]\s*then\s+return\b/.exec(body);
  if (once && new RegExp(`\\b${once[1]}\\s*\\[\\s*(?:player|plr|p)(?:\\.UserId)?\\s*\\]\\s*=\\s*(?:true|os\\.|tick)`).test(body)) return { per: true, weak: false };
  // a limiter defined elsewhere in the file and called from the body
  const helper = /\b([A-Za-z_]\w*)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = helper.exec(body))) {
    const n = escapeRe(m[1]);
    const def = new RegExp(`(?:function\\s+(?:[\\w.:]*)${n}\\s*\\(|\\b${n}\\s*=\\s*function\\s*\\()([\\s\\S]*?)\\bend\\b`).exec(whole);
    if (def && (timeFn.test(def[1]) || words.test(def[1]))) return { per: true, weak: false };
  }
  if (/debounce|busy|processing|inProgress|locked/i.test(body)) return { per: false, weak: true };
  return { per: false, weak: false };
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
      new RegExp(`[\\w.]*(?:${ECON_WORDS})\\w*\\s*[<>]=?|[<>]=?\\s*[\\w.]*(?:${ECON_WORDS})`, "i").test(c) ||
      (!!ownedRe && ownedRe.test(c)),
  );
}

function mutationFlags(body: string, masked: string) {
  const lines = body.split("\n");
  const economy = lines.some((l) => {
    const a = /(?<![=~<>])([-+*/]?=)(?!=)/.exec(l);
    if (a && !/^\s*local\b/.test(l)) {
      const lhs = l.slice(0, a.index);
      if ((ECON_RE.test(lhs) || /leaderstats/i.test(l)) && /\.Value\b|\]|\.\w+/.test(lhs)) return true;
    }
    return /IncrementAsync|ProcessReceipt/.test(l) || (/UpdateAsync|SetAsync/.test(l) && ECON_RE.test(l)) ||
      (/SetAttribute\s*\(/.test(l) && ECON_RE.test(l.split(",")[0]));
  });
  // table.insert into a table created inside the handler (building a reply) is not a state change
  const localTables = new Set([...masked.matchAll(/local\s+([A-Za-z_]\w*)\s*(?::[^=]+)?=\s*\{/g)].map((m) => m[1]));
  const inserts = [...masked.matchAll(/table\.insert\s*\(\s*([A-Za-z_][\w.]*)/g)].some((m) => !localTables.has(m[1]));
  const inventory = inserts || /:\s*Clone\s*\(|\.Parent\s*=(?!=)|:\s*Destroy\s*\(/.test(masked);
  const health = /:\s*TakeDamage\s*\(|\.Health\s*[-+]?=(?!=)|:\s*Kick\s*\(|:\s*BreakJoints\s*\(/.test(masked);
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
    const e = new RegExp(`([A-Za-z_][\\w.]*(?:${ECON_WORDS})\\w*)\\s*-=`, "i").exec(l) ??
      new RegExp(`([A-Za-z_][\\w.]*(?:${ECON_WORDS})\\w*)\\s*=\\s*\\1\\s*-`, "i").exec(l);
    if (e) out.push({ stat: e[1], line: i + 1, text: l.trim() });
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
function auditReceipt(h: Handler, remote: string): HandlerReport & { findings: Finding[] } {
  const findings: Finding[] = [];
  const add = (f: Omit<Finding, "remote" | "source">) => findings.push({ ...f, remote, source: "static", file: h.file });
  const info = h.params[0]?.name ?? "receiptInfo";
  const body = h.body;
  const mb = h.maskedBody;
  const lines = body.split("\n");
  const lineOfIdx = (idx: number) => h.startLine + body.slice(0, idx).split("\n").length - 1;

  if (!/\.ProductId\b|\[\s*["']ProductId["']\s*\]/.test(body)) {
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
    /GetPlayerByUserId\s*\(\s*[^)]*PlayerId/.test(body) ||
    /\.UserId\s*==\s*[\w.]*PlayerId|PlayerId\s*==\s*[\w.]*\.UserId/.test(body);
  if (!resolved) {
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

  const granted = mb.search(/\bPurchaseGranted\b/);
  if (granted >= 0) {
    const saveRe = /:\s*(?:SetAsync|UpdateAsync|IncrementAsync)\s*\(|:\s*Save\w*\s*\(|\b[Pp]rofile\w*\.Data\b/;
    const saveIdx = mb.search(saveRe);
    const reasons: string[] = [];
    if (saveIdx < 0) reasons.push("Nothing is saved before `PurchaseGranted` is returned, so a crash or shutdown before the next autosave loses the purchase.");
    else if (saveIdx > granted) reasons.push("`PurchaseGranted` is returned before the save runs.");
    else if (/\b(?:task\.spawn|task\.defer|coroutine\.wrap|spawn|delay|task\.delay)\s*\(/.test(mb.slice(0, saveIdx).split("\n").slice(-3).join("\n")))
      reasons.push("The save runs in a separate thread (task.spawn/defer), so `PurchaseGranted` is returned before it finishes and even if it fails.");
    else if (!/\bpcall\s*\(/.test(mb) && !/\b[Pp]rofile\w*\.Data\b/.test(mb)) reasons.push("The save is not wrapped in pcall, so a DataStore error crashes the callback after the item was granted.");
    else if (!/\bNotProcessedYet\b/.test(mb)) reasons.push("The callback never returns `NotProcessedYet`, so a failed save is still reported to Roblox as granted.");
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

  if (!/\.PurchaseId\b/.test(body)) {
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

export function auditHandler(h: Handler, remote: string, wholeClean: string): HandlerReport & { findings: Finding[] } {
  if (h.kind === "Receipt") return auditReceipt(h, remote);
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

  const facts = dataParams
    .filter((p) => p.name !== "...")
    .map((p) => analyzeParam(p.name, p.annotation, h.body, h.maskedBody, playerName));
  const pl = playerName ?? "player";

  for (const f of facts) {
    if (!f.used) continue;
    const t = expectedType(f);

    if (f.codeExecLine !== undefined) {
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
    if (!f.typeChecked) {
      const dangerous =
        f.economySinkLine !== undefined || f.instanceMutationLine !== undefined || f.numericSinkLine !== undefined ||
        f.tableIterLine !== undefined || f.codeExecLine !== undefined || f.loopBoundLine !== undefined;
      add({
        rule: "MISSING_TYPE_CHECK",
        severity: dangerous ? "high" : "medium",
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
          severity: f.proximityChecked ? "high" : "critical",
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
      } else if (f.instanceMutationLine === undefined && !f.ownershipChecked && !f.typeChecked) {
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
      const combat = /:\s*TakeDamage\s*\(|\.Health\s*[-+]?=|:\s*BreakJoints\s*\(/.test(h.maskedBody) ||
        /^(target|victim|enemy|npc|mob|monster|hit|hitpart|opponent)$/i.test(f.name);
      const reachable = /^(door|chest|lever|button|pickup|drop|crate|ore|tree|rock|node|resource|interactable|prompt|coin|gem|orb|collectible|loot|token|reward)s?$/i.test(f.name) ||
        // any world object the handler uses up (Destroy / reparent) while paying the player
        (/:\s*Destroy\s*\(|\.Parent\s*=/.test(f.instanceMutationText ?? "") && mutationFlags(h.body, h.maskedBody).economy);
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
      if (!f.lowerBound && !f.upperBound) {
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
      const money = f.numeric || ECON_RE.test(f.name);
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
    } else if (f.httpBodyLine !== undefined && f.httpUrlLine === undefined && !f.whitelisted && !(f.lengthChecked && rateLimitEvidence(h.body, wholeClean).per)) {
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
        severity: f.tableStoreLine !== undefined || f.economySinkLine !== undefined || h.body.match(/\.Value\s*[-+]=|\.Value\s*=/) ? "high" : "medium",
        title: `Client table \`${f.name}\` is ${f.tableStoreLine !== undefined ? "stored" : "iterated"} without a size/shape check`,
        detail: `The handler ${f.tableStoreLine !== undefined ? "stores the client's table directly" : "loops over the client's table"} with no entry cap or dedupe. Repeated ids (e.g. selling the same item 100 times in one call), huge tables and wrong element types all go through.`,
        param: f.name,
        line: lineAt(h, f.tableIterLine ?? f.tableStoreLine),
        fix: FIX.table(f.name),
      });
    }
  }

  // ---- handler-level checks ----
  const mutates = mutationFlags(h.body, h.maskedBody);
  const rate = rateLimitEvidence(h.body, wholeClean);
  const stateGuarded = stateGuardEvidence(h.body);

  if (!rate.per) {
    // A read-only RemoteFunction only costs a server thread per call: worth noting, not a medium risk.
    const sev: Severity = mutates.economy || mutates.health ? "high" : mutates.any ? "medium" : "low";
    add({
      rule: "NO_RATE_LIMIT",
      severity: rate.weak ? (sev === "high" ? "medium" : "low") : sev,
      title: rate.weak ? "Only a global debounce, no per-player rate limit" : "No per-player rate limit",
      detail: rate.weak
        ? "The handler uses a shared debounce flag. One player can hold it to block everyone else, and it does not cap how often each player fires."
        : `Nothing limits how often a player can fire this remote.${mutates.economy ? " Each call changes currency/stats, so an auto-clicker or exploit loop multiplies rewards." : ""}${h.kind === "Function" ? " RemoteFunctions also tie up a server thread per call." : ""}`,
      line: h.startLine,
      fix: FIX.rate(pl),
    });
  }

  for (const d of findDecrements(h.body)) {
    if (!hasAffordability(h.body, d.stat)) {
      add({
        rule: "MISSING_AFFORDABILITY_CHECK",
        severity: "high",
        title: `Subtracts from \`${d.stat}\` without checking the balance`,
        detail: `\`${d.text}\` runs without first checking that the player has enough. Balances go negative and purchases or upgrades become free.`,
        line: lineAt(h, d.line),
        evidence: d.text,
        fix: FIX.afford(d.stat),
      });
    }
  }

  if ((mutates.economy || mutates.health || mutates.inventory) && !stateGuarded) {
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
  const reports = handlers.map((h) => auditHandler(h, remoteName, extracted.clean));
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
    const remote = h.kind === "Receipt" ? "ProcessReceipt" : remoteLeaf(h.remoteExpr) || "unknown";
    const r = auditHandler(h, remote, extracted.clean);
    const fileOf = h.file ?? file;
    return { ...r, file: fileOf, remoteExpr: h.remoteExpr, findings: r.findings.map((f) => ({ ...f, file: fileOf })) };
  });
  const findings = withImpact(sortFindings(reports.flatMap((r) => r.findings)));
  return { handlers: reports.map(({ findings: _f, ...rest }) => rest), findings, summary: summarize(findings) };
}
