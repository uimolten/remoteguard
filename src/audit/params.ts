import { validatorCall } from "../config.js";
import { escapeRe, matchParen } from "../luau/lex.js";
import { splitArgs } from "../luau/resolve.js";

/**
 * Per-parameter facts gathered from a handler body. Everything here is a text
 * heuristic over Luau with comments removed; it is intentionally conservative
 * about what counts as validation (it has to be visible in the handler).
 */
export interface ParamFacts {
  name: string;
  annotation?: string;
  aliases: string[];
  used: boolean;
  // inferred kinds
  numeric: boolean;
  vector: boolean;
  stringy: boolean;
  tabley: boolean;
  instancey: boolean;
  // validation evidence
  typeChecked: boolean;
  coerced: boolean;
  nanChecked: boolean;
  lowerBound: boolean;
  upperBound: boolean;
  lengthChecked: boolean;
  ownershipChecked: boolean;
  proximityChecked: boolean;
  whitelisted: boolean;
  delegated?: string;
  // dangerous uses (line numbers relative to body, 1-based)
  economySinkLine?: number;
  economySinkText?: string;
  /** The amount was worked out by one of the game's own functions from the client value (e.g. a price for a slot number). */
  economyComputed?: boolean;
  numericSinkLine?: number;
  numericSinkText?: string;
  loopBoundLine?: number;
  instanceMutationLine?: number;
  instanceMutationText?: string;
  instanceMutationChild?: boolean;
  instanceReadLine?: number;
  stringSinkLine?: number;
  stringSinkText?: string;
  tableIterLine?: number;
  tableStoreLine?: number;
  codeExecLine?: number;
  codeExecText?: string;
  /** require() of a child of a client-chosen Instance, not of the value itself. */
  codeExecChild?: boolean;
  /** `Actions[name](player)`: the client value names the function that is called. */
  memberCallLine?: number;
  memberCallText?: string;
  /** The table is a module, _G or self rather than a list written for this purpose. */
  memberCallOpen?: boolean;
  /** `data[key] = value`: the client value names the field that is written. */
  memberWriteLine?: number;
  memberWriteText?: string;
  memberWriteSettings?: boolean;
  /** The client value picks which DataStore key is read or written. */
  dataStoreKeyLine?: number;
  dataStoreKeyText?: string;
  /** The client value is written into a DataStore as-is. */
  dataStoreValueLine?: number;
  dataStoreValueText?: string;
  /** Client text shown to other players (TextLabels, FireAllClients, display attributes, cross-server messages). */
  textDisplayLine?: number;
  textDisplayText?: string;
  /** The text goes through TextService filtering (or a filter helper) in the handler. */
  textFiltered: boolean;
  /** The client value moves the caller's own character (CFrame/Position/PivotTo/MoveTo). */
  positionSinkLine?: number;
  positionSinkText?: string;
  /** The client value is part of an HttpService request URL, or its body. */
  httpUrlLine?: number;
  httpBodyLine?: number;
  httpText?: string;
  /** In the URL, the client value is the whole URL or its start (not just a query value). */
  httpUrlWhole: boolean;
  /** Escaped (UrlEncode), matched against an anchored pattern, or checked to be a number: safe inside a URL path or query. */
  urlSafe: boolean;
}

const ECON_SET = new Set(
  ("coin cash money gold gem point xp exp experience balance credit token score kill win level lvl reward diamond buck currency currencie stat leaderstat crystal shard soul rebirth ticket robux wallet bank " +
    "damage").split(" "),
);

/**
 * Does this expression name a currency or stat? Matches whole words inside camelCase/snake_case names, so
 * `stats.Coins` and `total_cash` count but `state.ready` (stat), `explosion.Position` (exp) and `window` (win) don't.
 */
export function isEcon(text: string): boolean {
  for (const w of text.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? []) {
    const l = w.toLowerCase();
    if (ECON_SET.has(l) || (l.endsWith("s") && ECON_SET.has(l.slice(0, -1)))) return true;
  }
  return false;
}

export interface TaintContext {
  /** Does calling `fn` with a client value as argument `arg` give the client value back? undefined = can't tell. */
  returnsArg?: (fn: string, arg: number) => boolean | undefined;
  /** Is this function's source available (so it is analysed on its own)? */
  known?: (fn: string) => boolean;
  /** Names of all client-sent parameters in this function. */
  clientNames?: string[];
}

/** Functions whose result is still the client's value (converted, trimmed, wrapped or validated). */
const PASS_THROUGH = /^(?:tonumber|tostring|select|unpack|assert|math\.(?!sqrt|sin|cos|tan|atan2?|noise|random|log|exp)\w+|string\.\w+|utf8\.\w+|bit32\.\w+|table\.(?:clone|unpack|concat|pack|find|move)|Vector[23]\.\w+|CFrame\.\w+|UDim2?\.\w+|Color3\.\w+|Region3\.\w+|Ray\.\w+|NumberRange\.\w+)$/;
const PASS_THROUGH_LEAF = /^(?:JSONEncode|JSONDecode|UrlEncode|FindFirst\w+|WaitForChild|GetPlayer\w*|GetChildren|GetDescendants)$|sanit|valid|clean|clamp|filter|trim|normali[sz]e|parse|coerce|round|floor|escape|encode|decode|safe|^(?:format|sub|gsub|lower|upper|match|gmatch|split|rep|reverse)$/i;

/**
 * Remove what the server decides from an expression: results of server functions and table lookups that only take the
 * client value as an argument or key (`Codes.get(code).amount`, `PRICES[id] * 2`). What is left is what the client
 * controls directly.
 */
export function stripServerValues(expr: string, isTaint: RegExp, ctx: TaintContext = {}): string {
  let s = expr;
  const call = /(?<![\w.:])([A-Za-z_][\w.]*)?((?:\s*:\s*[A-Za-z_]\w*)?)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = call.exec(s))) {
    const name = ((m[1] ?? "") + (m[2] ?? "")).replace(/\s+/g, "");
    if (!name || /^(?:and|or|not|if|then|else|function|return)$/.test(name)) continue;
    const open = m.index + m[0].length - 1;
    const close = matchParen(s, open);
    if (isTaint.test(name) || PASS_THROUGH.test(name) || PASS_THROUGH_LEAF.test(name.split(/[.:]/).pop()!)) continue;
    const args = splitArgs(s, open + 1, close).map(([a, b]) => s.slice(a, b));
    if (args.some((a, i) => isTaint.test(a) && ctx.returnsArg?.(name, i))) continue;
    // drop the call and whatever is read from its result
    const tail = /^(?:\s*(?:[.:]\s*[A-Za-z_]\w*|\[[^\]]*\]|\([^()]*\)))*/.exec(s.slice(close + 1))![0].length;
    s = s.slice(0, m.index) + " __server__ " + s.slice(close + 1 + tail);
    call.lastIndex = m.index;
  }
  // T[id], T[id].Price, T.sub[id]: chosen by the client, decided by the server
  for (let prev = ""; prev !== s; ) {
    prev = s;
    s = s.replace(/(?<![\w.:])([A-Za-z_][\w.]*)\s*\[[^[\]]*\](?:\.[A-Za-z_]\w*|\[[^[\]]*\])*/g, (all, root: string) => (isTaint.test(root) ? all : " __server__ "));
  }
  return s;
}

const ANN_BASE = /^\(?\s*([A-Za-z_][\w.]*)/;
/** What a Luau annotation says the value should be (it proves nothing at runtime, but tells us how it is meant to be used). */
export function annotatedKind(annotation?: string): "number" | "string" | "boolean" | "vector" | "table" | "instance" | undefined {
  if (!annotation) return undefined;
  if (/^\s*\{/.test(annotation)) return "table";
  const base = ANN_BASE.exec(annotation)?.[1];
  if (!base || /\|/.test(annotation)) return undefined;
  if (base === "number" || base === "string" || base === "boolean") return base;
  if (/^(?:Vector[23]|Vector[23]int16|CFrame|Ray|Region3)$/.test(base)) return "vector";
  if (/^(?:Instance|Player|Model|Part|BasePart|MeshPart|Tool|Folder|Humanoid|Accessory|GuiObject|ObjectValue)$/.test(base)) return "instance";
  return undefined;
}

const STRING_METHODS = new Set([
  "sub", "lower", "upper", "len", "match", "gmatch", "gsub", "find", "format", "rep", "byte", "split", "reverse",
]);

const DESTRUCTIVE_METHODS = new Set([
  "Destroy", "ClearAllChildren", "BreakJoints", "TakeDamage", "Kick", "SetAttribute", "Clone", "Remove",
  "MoveTo", "PivotTo", "SetPrimaryPartCFrame", "SetNetworkOwner", "AddTag", "RemoveTag", "LoadCharacter",
  "ApplyImpulse", "ApplyAngularImpulse", "UnequipTools", "EquipTool", "AddItem",
]);

const NUMERIC_NAME = /^(amount|amt|price|cost|qty|quantity|count|num|number|n|damage|dmg|speed|multiplier|mult|value|val|delta|power|size|scale|distance|dist|x|y|z|pos|position|dir|direction|cf|cframe|velocity|vel|bet|wager|stake|level|lvl|reward|coins|cash|money|gems|time|duration|index|idx|slot|seconds)$/i;
const INSTANCE_NAME = /^(part|target|victim|instance|inst|obj|object|model|tool|plot|other|otherplayer|targetplayer|player2|plr2|character|char|block|door|npc|hit|hitpart|enemy|base|building|structure|pet|vehicle|seat|chest)$/i;
const STRING_NAME = /^(name|text|msg|message|item|itemname|itemid|id|key|action|mode|setting|settingname|title|desc|description|label|tag|code|cmd|command|str|petname|toolname|choice|option|kind|type|category)$/i;
const TABLE_NAME = /^(data|items|list|args|payload|info|opts|options|config|settings|tbl|table|t|order|cart|loadout)$/i;

function idRe(ids: string[]): string {
  return `(?<![\\w.:])(?:${ids.map(escapeRe).join("|")})(?![\\w])`;
}

function firstLine(lines: string[], re: RegExp): number | undefined {
  for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) return i + 1;
  return undefined;
}

function firstLineWhere(lines: string[], pred: (line: string, i: number) => boolean): number | undefined {
  for (let i = 0; i < lines.length; i++) if (pred(lines[i], i)) return i + 1;
  return undefined;
}

/** Collect local aliases derived from `name` (e.g. `local n = tonumber(amount)`). */
export function collectAliases(name: string, maskedBody: string, playerName: string | undefined, lookups?: Set<string>, ctx: TaintContext = {}, containers?: Set<string>, computed?: Set<string>): string[] {
  const aliases = new Set([name]);
  const assignRe = /(?:^|\n)\s*(?:local\s+)?([A-Za-z_][\w]*(?:\s*:\s*[^,=\n]+)?(?:\s*,\s*[A-Za-z_][\w]*(?:\s*:\s*[^,=\n]+)?)*)\s*=(?!=)\s*([^\n]+)/g;
  let changed = true;
  while (changed) {
    changed = false;
    const ids = idRe([...aliases]);
    const mentions = new RegExp(ids);
    assignRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = assignRe.exec(maskedBody))) {
      let rhs = m[2];
      // `local payload = HttpService:JSONEncode({` ... `})`: take the whole bracketed expression
      const opens = (rhs.match(/[({[]/g) ?? []).length - (rhs.match(/[)}\]]/g) ?? []).length;
      if (opens > 0) {
        const from = m.index + m[0].length;
        let depth = opens;
        let i = from;
        for (; i < maskedBody.length && depth > 0; i++) {
          const ch = maskedBody[i];
          if (ch === "(" || ch === "{" || ch === "[") depth++;
          else if (ch === ")" || ch === "}" || ch === "]") depth--;
        }
        rhs = (rhs + maskedBody.slice(from, i)).replace(/\s*\n\s*/g, " ");
      }
      if (!mentions.test(rhs)) continue;
      if (!mentions.test(stripServerValues(rhs, mentions, ctx))) continue;
      // server-side table lookups keyed by client data are not client values
      if (new RegExp(`^\\s*[A-Za-z_][\\w.]*\\s*\\[\\s*${ids}\\s*\\]\\s*(?:$|or\\b)`).test(rhs)) continue;
      if (new RegExp(`^\\s*[A-Za-z_][\\w.]*\\s*\\[\\s*${ids}\\s*\\]\\s*\\.`).test(rhs)) continue;
      // values read from server objects under a client-chosen name (e.g. `player:GetAttribute(id .. "Level")`)
      // are server data, as long as the object itself is not client-controlled
      const attr = /^\s*([A-Za-z_][\w.]*)\s*:\s*GetAttribute\s*\(([^)]*)\)\s*(?:or\b[^\n]*)?$/.exec(rhs);
      if (attr && !mentions.test(attr[1])) continue;
      if (new RegExp(`^\\s*[A-Za-z_][\\w.]*\\s*\\[[^\\]]*${ids}[^\\]]*\\]\\s*(?:$|or\\b)`).test(rhs) && !mentions.test(rhs.replace(/\[[^\]]*\]/g, "[]"))) continue;
      // lookups scoped to the calling player's own objects are owned
      if (playerName && new RegExp(`^\\s*${escapeRe(playerName)}[\\w.:]*\\s*:\\s*(?:FindFirstChild|WaitForChild|FindFirstChildOfClass)\\s*\\(`).test(rhs)) continue;
      // boolean results of comparisons are not aliases
      // (`typeof(x) == "Instance" and x:FindFirstChild("A")` is the part after `and`)
      const value = rhs.split(/\band\b/).pop()!.replace(/^\s*if\b.*?\bthen\b/, "");
      if (/^\s*(?:typeof|type)\s*\(/.test(value) || /[=~]=|[<>]/.test(value.replace(/->/g, ""))) {
        if (!/^\s*(?:tonumber|math\.|[A-Za-z_][\w.]*\s*:\s*FindFirstChild)/.test(value)) continue;
      }
      const isLookup = new RegExp(`:\\s*(?:FindFirstChild|WaitForChild|FindFirstChildOfClass|FindFirstAncestor)\\w*\\s*\\(\\s*(?:tostring\\s*\\(\\s*)?${ids}`).test(rhs);
      for (const lhs of m[1].split(",")) {
        const nm = lhs.split(":")[0].trim();
        if (nm && !aliases.has(nm) && nm !== playerName) {
          aliases.add(nm);
          if (isLookup) lookups?.add(nm);
          // `local cost = getCost(x, y)`: worked out by one of the game's own functions
          const viaFn = [...rhs.matchAll(/(?<![\w.:])([A-Za-z_][\w.]*(?::[A-Za-z_]\w*)?)\s*\(/g)].some((c) => ctx.known?.(c[1]));
          const from = [...aliases].filter((a) => a !== nm && new RegExp(idRe([a])).test(rhs));
          if (viaFn || (from.length > 0 && from.every((a) => computed?.has(a)))) computed?.add(nm);
          // `local entry = { id = itemId, price = PRICES[itemId] }`: holds the client value next to server ones
          if (/^\s*\{/.test(rhs) || (containers && new RegExp(`^\\s*(?:${[...containers].map(escapeRe).join("|") || "(?!)"})\\b`).test(rhs))) containers?.add(nm);
          changed = true;
        }
      }
    }
  }
  return [...aliases];
}

export function analyzeParam(
  name: string,
  annotation: string | undefined,
  body: string,
  maskedBody: string,
  playerName: string | undefined,
  ctx: TaintContext = {},
): ParamFacts {
  const lookups = new Set<string>();
  const containers = new Set<string>();
  const computed = new Set<string>();
  const aliases = collectAliases(name, maskedBody, playerName, lookups, ctx, containers, computed);
  const kind = annotatedKind(annotation);
  const ID = idRe(aliases);
  // the client argument itself (and direct transforms of it), excluding instances found *by* it,
  // used to infer what type the client actually sends
  const direct = aliases.filter((a) => !lookups.has(a));
  const DID = idRe(direct);
  const has = (re: string, flags = "") => new RegExp(re, flags).test(body);
  const hasM = (re: string, flags = "") => new RegExp(re, flags).test(maskedBody);
  const lines = body.split("\n");
  const mlines = maskedBody.split("\n");

  const used = new RegExp(ID).test(maskedBody);

  // ---------- validation evidence ----------
  const typeofCheck = has(`(?:typeof|type)\\s*\\(\\s*${ID}(?:\\.\\w+)*\\s*\\)`);
  const isA = has(`${ID}\\s*:\\s*IsA\\s*\\(`);
  const validatorLib = has(`\\bt\\s*\\.\\s*\\w+\\s*\\(\\s*${ID}`);
  const coerced = has(`tonumber\\s*\\(\\s*${ID}`) || has(`tostring\\s*\\(\\s*${ID}`);
  const tableLookup = hasM(`[A-Za-z_][\\w.]*\\s*\\[\\s*${ID}\\s*\\]`);
  // `accept == true` can only be true or false, whatever the client sent
  const boolCompare = hasM(`${ID}\\s*[=~]=\\s*(?:true|false)\\b`);
  const enumCompare = has(`${ID}\\s*[=~]=\\s*["'\`]`) || has(`["'\`]\\s*[=~]=\\s*${ID}`);
  const tableFind = has(`table\\.find\\s*\\(\\s*[\\w.]+\\s*,\\s*${ID}`);
  const ownedLookup = playerName
    ? has(`${escapeRe(playerName)}[\\w.:]*\\s*:\\s*(?:FindFirstChild|WaitForChild)\\s*\\(\\s*${ID}`)
    : false;
  const getPlayerFrom = has(`GetPlayer(?:FromCharacter|ByUserId)\\s*\\(\\s*${ID}`);
  const delegatedM = new RegExp(`\\b([A-Za-z_]\\w*(?:valid|Valid|check|Check|sanit|Sanit|assert|Assert|guard|Guard|verify|Verify|ensure|Ensure)\\w*)\\s*\\(\\s*${ID}`).exec(body)
    ?? new RegExp(`\\b((?:valid|check|sanit|guard|verify|ensure|is)[A-Z]?\\w*)\\s*\\(\\s*${ID}`).exec(body);
  const delegated = delegatedM && !/^(typeof|type|tonumber|tostring)$/.test(delegatedM[1]) ? delegatedM[1] : undefined;
  // ids the server resolves itself (GetPlayerByUserId) behave like a whitelist lookup
  const serverResolved = has(`GetPlayerByUserId\\s*\\(\\s*${ID}`);
  // `if playerPlots[player.UserId] ~= plotIndex then return end`: only the server's own value gets through
  const sameAsServer = [...maskedBody.matchAll(new RegExp(`\\bif\\s+(?:([\\w.\\[\\]]+)\\s*~=\\s*${ID}|${ID}\\s*~=\\s*([\\w.\\[\\]]+))\\s*then\\s*return\\b`, "g"))].some((m) => {
    const other = m[1] ?? m[2];
    return other && !/^(?:nil|true|false|[\d.]+)$/.test(other) && !new RegExp(ID).test(other) && !aliases.includes(other) && !(ctx.clientNames ?? []).some((n) => new RegExp(idRe([n])).test(other));
  });
  const whitelisted = tableLookup || enumCompare || tableFind || ownedLookup || serverResolved || sameAsServer;

  // RemoteGuard's RemoteValidator module (and the same API under the name `Validator`)
  const rvMethods = new Set<string>();
  for (const vm of body.matchAll(new RegExp(`\\b(?:RemoteValidator|Validator)\\s*\\.\\s*(\\w+)\\s*\\(\\s*${ID}`, "g"))) rvMethods.add(vm[1]);
  // SafeText.forBroadcast/forUser type-check, length-check and filter the text
  if (new RegExp(`\\bSafeText\\s*\\.\\s*for\\w+\\s*\\(\\s*${ID}`).test(body)) rvMethods.add("string");
  // the project's own validators (remoteguard.json): trusted to check type, range and length
  const own = validatorCall();
  if (own && new RegExp(`(?<![\\w.:])(?:${own})\\s*\\([^)\\n]*?${ID}`).test(body)) for (const m of ["number", "string", "array", "instance"]) rvMethods.add(m);
  const rv = (...names: string[]) => names.some((n) => rvMethods.has(n));
  const rvWhitelisted = rv("oneOf");
  const typeChecked = typeofCheck || boolCompare || isA || validatorLib || coerced || whitelisted || rvWhitelisted || getPlayerFrom || !!delegated || rvMethods.size > 0;

  const nanChecked =
    rv("number", "vector3", "unitVector", "cframe", "oneOf") ||
    has(`${ID}(?:\\.\\w+)?\\s*~=\\s*${ID}`) ||
    has(`${ID}(?:\\.\\w+)?\\s*==\\s*${ID}`) ||
    has(`math\\.huge`) ||
    has(`\\w*(?:finite|Finite|FINITE|nan|NaN|Nan|NAN)\\w*\\s*\\(\\s*${ID}`) ||
    (!!delegated && /finite|nan|valid|check|sanit/i.test(delegated));

  // bounds: comparisons against small literals are lower bounds, others upper
  let lowerBound = false;
  let upperBound = false;
  const cmpA = new RegExp(`${ID}(?:\\.\\w+)*\\s*([<>]=?)\\s*(-?[\\w.#()]+)`, "g");
  const cmpB = new RegExp(`(-?[\\w.#()]+)\\s*([<>]=?)\\s*${ID}(?![\\w.])`, "g");
  const isSmallLiteral = (s: string) => /^-?\d+(\.\d+)?$/.test(s) && Number(s) <= 1;
  let mm: RegExpExecArray | null;
  while ((mm = cmpA.exec(maskedBody))) {
    if (isSmallLiteral(mm[2])) lowerBound = true;
    else upperBound = true;
  }
  while ((mm = cmpB.exec(maskedBody))) {
    if (isSmallLiteral(mm[1])) lowerBound = true;
    else upperBound = true;
  }
  if (has(`math\\.clamp\\s*\\(\\s*(?:(?:math\\.\\w+|tonumber)\\s*\\(\\s*)*${ID}`)) lowerBound = upperBound = true;
  if (has(`math\\.max\\s*\\([^)]*${ID}`)) lowerBound = true;
  if (has(`math\\.min\\s*\\([^)]*${ID}`)) upperBound = true;
  if (has(`${ID}\\.Magnitude\\s*[<>]`) || has(`[<>]=?\\s*${ID}\\.Magnitude`)) upperBound = lowerBound = true;
  // |x - c| < eps and (a - x).Magnitude > reach style bounds
  if (has(`math\\.abs\\s*\\([^\\n]*${ID}[^\\n]*\\)\\s*[<>]`)) upperBound = lowerBound = true;
  if (has(`\\([^\\n]*${ID}[^\\n]*\\)\\.Magnitude\\s*[<>]`)) upperBound = lowerBound = true;
  if (whitelisted || rvWhitelisted || (!!delegated && !/type/i.test(delegated))) lowerBound = upperBound = true;
  if (rv("number", "vector3", "unitVector", "near", "canTarget")) lowerBound = upperBound = true;

  const lengthChecked =
    rv("string", "array", "record", "oneOf") ||
    hasM(`#\\s*${ID}`) || has(`(?:string|utf8)\\.len\\s*\\(\\s*${ID}`) || has(`${ID}\\s*:\\s*len\\s*\\(`) || whitelisted;

  const pn = playerName ? escapeRe(playerName) : "player";
  const ownershipChecked =
    rv("ownedBy", "canTarget") ||
    has(`${ID}\\s*:\\s*IsDescendantOf\\s*\\(`) ||
    has(`${ID}\\s*:\\s*FindFirstAncestor\\w*\\s*\\(`) ||
    has(`${ID}(?:\\.\\w+)*\\.Parent\\s*[=~]=`) ||
    has(`[=~]=\\s*${ID}(?:\\.\\w+)*\\.Parent`) ||
    has(`${ID}(?:\\.\\w+)*\\s*:\\s*GetAttribute\\s*\\(\\s*["'\`]\\w*(?:Owner|owner|UserId|Player)`) ||
    has(`${ID}\\.Owner`) ||
    has(`${ID}\\s*[=~]=\\s*${pn}\\b`) ||
    has(`\\b${pn}(?:\\.\\w+)*\\s*[=~]=\\s*${ID}`) ||
    has(`GetPlayerFromCharacter\\s*\\(\\s*${ID}`) ||
    has(`${ID}(?:\\.\\w+)*\\.Team\\s*[=~]=`) ||
    has(`HasTag\\s*\\(\\s*${ID}`) ||
    tableFind ||
    ownedLookup;
  const proximityChecked = rv("near", "canTarget") || lines.some((l) => /Magnitude|Distance|distance/.test(l) && new RegExp(ID).test(l));

  // ---------- kinds ----------
  const arith =
    hasM(`${ID}(?:\\.\\w+)*\\s*[-+*/%^](?![-=.])`) ||
    hasM(`(?<![-.])[-+*/%^]=?\\s*${ID}`) ||
    hasM(`math\\.\\w+\\s*\\([^)]*${ID}`);
  const numericCmp = hasM(`${ID}(?:\\.\\w+)*\\s*[<>]`) || hasM(`[<>]=?\\s*${ID}`);
  const boolName = kind === "boolean" || /^(?:is|has|can|should|wants?|enabled?|toggle|state|on|active)(?:[A-Z]\w*)?$/.test(name) && !/\bnumber\b/.test(annotation ?? "");
  const vector =
    kind === "vector" || (/^(?:origin|position|pos|direction|dir|cf|cframe|lookvector|velocity|hitpos\w*)$/i.test(name) && kind === undefined && hasM(`${ID}\\s*[-+*]|\\.\\w+\\s*\\(\\s*${ID}|,\\s*${ID}`) && !hasM(`${ID}\\s*\\.\\.|\\.\\.\\s*${ID}`)) ||
    has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["'](?:Vector3|Vector2|CFrame)`) ||
    hasM(`${ID}\\.(?:Magnitude|Unit|X|Y|Z|Position|LookVector)\\b`) ||
    hasM(`(?:CFrame|Vector3|Vector2)\\.\\w+\\s*\\([^)]*${ID}`) ||
    hasM(`\\.(?:CFrame|Position|Velocity|AssemblyLinearVelocity)\\s*=\\s*${ID}`);
  const numericTypeof = has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["']number`);
  const valueIds = aliases.filter((a) => !lookups.has(a));
  const VAL = new RegExp(idRe(valueIds));
  const feeds = (expr: string) => VAL.test(expr) && VAL.test(stripServerValues(expr, VAL, ctx));
  // `local axis = door:GetAttribute("Axis")`: what an object the client points at holds is the server's own number
  const fromObject = new Set<string>();
  const isObject = (a: string) => [...maskedBody.matchAll(new RegExp(`(?<![\\w.])${escapeRe(a)}\\s*:\\s*([A-Za-z_]\\w*)\\s*\\(`, "g"))].some((m) => !STRING_METHODS.has(m[1]));
  const objectNames = aliases.filter(isObject);
  if (objectNames.length) {
    const read = new RegExp(`${idRe(objectNames)}(?:\\s*\\.\\s*[A-Za-z_]\\w*|\\s*:\\s*[A-Za-z_]\\w*\\s*\\([^()]*\\))+`, "g");
    for (const a of aliases) {
      if (a === name || objectNames.includes(a)) continue;
      const defs = [...maskedBody.matchAll(new RegExp(`(?<![\\w.])${escapeRe(a)}\\s*(?::[^=\\n]+)?=(?!=)([^\\n]*)`, "g"))].map((m) => m[1].replace(read, " "));
      const left = aliases.filter((x) => x !== a && !fromObject.has(x));
      if (defs.length && (!left.length || defs.every((d) => !new RegExp(idRe(left)).test(d)))) fromObject.add(a);
    }
  }
  const NUM = new RegExp(idRe(valueIds.filter((a) => !fromObject.has(a))));
  const feedsNumber = (expr: string) => NUM.test(expr) && feeds(expr);
  const numericSinkLine = firstLineWhere(mlines, (l) => {
    if (!NUM.test(l)) return false;
    const set = /\.(?:WalkSpeed|JumpPower|JumpHeight|Health|MaxHealth|CFrame|Position|Size|Velocity|AssemblyLinearVelocity|Transparency|Volume|PlaybackSpeed|Value)\s*[-+]?=(?!=)(.*)$/.exec(l);
    if (set && feedsNumber(set[1])) return true;
    const call = /:(?:TakeDamage|PivotTo|MoveTo|SetPrimaryPartCFrame|ApplyImpulse)\s*\((.*)$|\b(?:task\.)?wait\s*\((.*)$|string\.rep\s*\((.*)$|\btable\.create\s*\((.*)$/.exec(l);
    return !!call && feedsNumber(call[1] ?? call[2] ?? call[3] ?? call[4] ?? "");
  });
  const loopBoundLine = firstLine(mlines, new RegExp(`\\bfor\\s+\\w+\\s*=\\s*[^,]+,\\s*${ID}`));
  const numeric =
    used && kind !== "string" && kind !== "boolean" && !has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*~=\\s*["']boolean`) && kind !== "instance" && !boolName && (kind === "number" || arith || numericCmp || numericTypeof || vector || loopBoundLine !== undefined ||
      (numericSinkLine !== undefined && !/string\.rep/.test(mlines[numericSinkLine - 1])) ||
      has(`tonumber\\s*\\(\\s*${ID}`) || NUMERIC_NAME.test(name));

  const instMethodRe = new RegExp(`${ID}(?:\\.[A-Z]\\w*)*\\s*:\\s*(\\w+)\\s*\\(`, "g");
  let instanceMethod = false;
  let instanceMutationLine: number | undefined;
  let instanceMutationText: string | undefined;
  let instanceMutationChild = false;
  // `local rope = part:FindFirstChild("Rope")`: one child, named by the server
  const namedChild = new Set([...body.matchAll(new RegExp(`local\\s+([A-Za-z_]\\w*)\\s*(?::[^=\\n]+)?=[^\\n]*${ID}\\s*:\\s*(?:FindFirstChild|WaitForChild)\\s*\\(\\s*["'][^"']+["'][^\\n]*$`, "gm"))].map((m) => m[1]).filter((n) => !direct.includes(n) || n !== name));
  for (let i = 0; i < mlines.length; i++) {
    const l = mlines[i];
    instMethodRe.lastIndex = 0;
    let im: RegExpExecArray | null;
    while ((im = instMethodRe.exec(l))) {
      if (STRING_METHODS.has(im[1])) continue;
      instanceMethod = true;
      if (DESTRUCTIVE_METHODS.has(im[1]) && instanceMutationLine === undefined) {
        instanceMutationLine = i + 1;
        instanceMutationText = lines[i].trim();
        instanceMutationChild = im[1] === "Destroy" && namedChild.has(/[A-Za-z_]\w*/.exec(im[0])?.[0] ?? "");
      }
    }
    if (instanceMutationLine === undefined) {
      const propSet = new RegExp(`${ID}(?:\\.[A-Za-z_]\\w*)+\\s*[-+*/]?=(?!=)`).test(l);
      const reparent = new RegExp(`\\.Parent\\s*=\\s*${ID}`).test(l);
      if (propSet || reparent) {
        instanceMutationLine = i + 1;
        instanceMutationText = lines[i].trim();
      }
    }
  }
  const pascalRead = hasM(`${DID}\\.(?:[A-Z]\\w*|leaderstats)`);
  let directInstanceMethod = false;
  const dRe = new RegExp(`${DID}(?:\\.[A-Z]\\w*)*\\s*:\\s*(\\w+)\\s*\\(`, "g");
  for (const dm of maskedBody.matchAll(dRe)) if (!STRING_METHODS.has(dm[1])) directInstanceMethod = true;
  const instancey =
    used && (directInstanceMethod || rv("instance", "ownedBy", "near", "canTarget") || pascalRead || isA || getPlayerFrom ||
      has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["']Instance`) ||
      kind === "instance" || INSTANCE_NAME.test(name)) && !vector && !["number", "string", "boolean", "table"].includes(kind ?? "");
  const instanceReadLine = instancey ? firstLine(mlines, new RegExp(`${ID}\\s*[.:]`)) : undefined;

  const stringy =
    used && kind !== "number" && kind !== "boolean" && kind !== "vector" && kind !== "instance" && (kind === "string" || hasM(`${ID}\\s*:\\s*(?:${[...STRING_METHODS].join("|")})\\s*\\(`) ||
      hasM(`\\.\\.\\s*${ID}|${ID}\\s*\\.\\.`) ||
      has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["']string`) ||
      has(`(?:FindFirstChild|WaitForChild|GetAsync|SetAsync)\\s*\\(\\s*${ID}`) ||
      enumCompare || STRING_NAME.test(name));
  const stringSinkLine = firstLineWhere(mlines, (l) =>
    new RegExp(ID).test(l) &&
    (/\.(Name|Text|Title|Message)\s*=(?!=)/.test(l) ||
      /:(SetAttribute|SetAsync|UpdateAsync|PublishAsync|FireAllClients|FireClient)\s*\(/.test(l) ||
      /string\.(rep|format)\s*\(/.test(l)),
  );

  const tableIterLine = firstLine(mlines, new RegExp(`(?:\\bi?pairs\\s*\\(\\s*${ID}\\s*\\)|\\bin\\s+${ID}\\s+do\\b|table\\.(?:unpack|concat|sort)\\s*\\(\\s*${ID})`));
  const tableStoreLine = firstLine(mlines, new RegExp(`(?:SetAsync|UpdateAsync|SetAttribute)\\s*\\([^\\n]*,\\s*${ID}\\s*\\)`));
  const tabley =
    used && !["number", "string", "boolean", "vector", "instance"].includes(kind ?? "") && (kind === "table" || tableIterLine !== undefined || hasM(`${ID}\\s*\\[`) || hasM(`${ID}\\.[a-z]\\w*`) ||
      has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["']table`) || TABLE_NAME.test(name));

  // economy sink: client-controlled value written into currency / stats / data
  let economySinkLine: number | undefined;
  let economySinkText: string | undefined;
  let economyComputed = false;
  const boolish = kind === "boolean" || has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["']boolean`);
  const valueAliases = aliases.filter((a) => !containers.has(a) && !lookups.has(a));
  const VID = new RegExp(idRe(valueAliases));
  const localTables = new Set([...maskedBody.matchAll(/local\s+([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*\{/g)].map((m) => m[1]));
  // `local model = hit.target` + `model:FindFirstChild(...)`: `hit` is a client table that holds an object, not an object
  const clientTables = new Set(valueAliases.filter((a) => {
    const e = escapeRe(a);
    if (new RegExp(`(?<![\\w.])${e}\\s*:\\s*[A-Za-z_]`).test(maskedBody) || new RegExp(`typeof\\s*\\(\\s*${e}\\s*\\)\\s*[=~]=\\s*["']Instance`).test(body)) return false;
    return new RegExp(`(?<![\\w.])${e}\\.\\w+\\s*:\\s*[A-Za-z_]\\w*\\s*\\(`).test(maskedBody) ||
      [...maskedBody.matchAll(new RegExp(`local\\s+([A-Za-z_]\\w*)\\s*(?::[^=\\n]+)?=\\s*${e}\\.\\w+\\s*$`, "gm"))].some((m) => new RegExp(`(?<![\\w.])${m[1]}\\s*:\\s*[A-Za-z_]`).test(maskedBody));
  }));
  const objects = valueAliases.filter((a) => !clientTables.has(a));
  /** The client value itself (not a server value picked with it) is part of this expression. */
  const direct2 = (expr: string) => {
    if (!VID.test(expr)) return false;
    let e = stripServerValues(expr, VID, ctx).replace(/#\s*[\w.]+/g, "");
    // properties and attributes of an object the client points at are the server's own data
    if (instancey && objects.length) e = e.replace(new RegExp(`${idRe(objects)}(?:\\s*\\.\\s*[A-Za-z_]\\w*|\\s*:\\s*[A-Za-z_]\\w*\\s*\\([^()]*\\))+`, "g"), " __server__ ");
    return VID.test(e);
  };
  for (let i = 0; i < mlines.length && economySinkLine === undefined && !boolish; i++) {
    const ml = mlines[i];
    const cl = lines[i];
    const assign = /(?<![=~<>])([-+*/]?=)(?!=)/.exec(ml);
    const lhs = assign ? cl.slice(0, assign.index).replace(/^.*\b(?:then|do|else|end)\b|^.*;/, "") : "";
    // two statements on one line (`a.x = 1 b.y = 2`): stop at the second
    const rhs = assign ? ml.slice(assign.index + assign[0].length).replace(/(?<=[\w)\]"'}])\s+(?!(?:and|or|not|then|else)\b)[A-Za-z_][\w.[\]]*\s*[-+*/]?=(?!=).*$/, "") : "";
    const root = /^\s*([A-Za-z_]\w*)/.exec(lhs)?.[1];
    const inner = /[.[]/.test(lhs) || (assign && assign[1] !== "=");
    const comparison = /[=~]=|[<>]/.test(rhs) && !/\b(?:and|or)\b/.test(rhs);
    const call = /(?<![\w.:])([A-Za-z_][\w.]*(?:\s*:\s*[A-Za-z_]\w*)?)\s*\(/g;
    if (assign && inner && !comparison && !/^\s*local\b/.test(lhs) && !(root && localTables.has(root)) &&
      // `request.coins = amount`: filling in the client's own table changes nobody's balance
      !(assign[1] === "=" && root && valueAliases.includes(root) && !isObject(root) && /^\s*\w+\s*\.\s*\w+\s*$/.test(lhs)) &&
      // `data.pendingRebirth = request` remembers a choice, it doesn't pay anything
      !/[.[]\s*["']?(?:pending|selected|requested|chosen)\w*["']?\s*\]?\s*$/i.test(lhs) &&
      (isEcon(lhs) || /leaderstats/i.test(lhs) || /\.Health\s*$/.test(lhs)) && direct2(rhs.replace(/\bend\b.*$/, ""))) {
      economySinkLine = i + 1;
    }
    for (let c = call.exec(ml); c && economySinkLine === undefined; c = call.exec(ml)) {
      const fn = c[1].replace(/\s+/g, "");
      const leaf = fn.split(/[.:]/).pop()!;
      const open = c.index + c[0].length - 1;
      const args = splitArgs(ml, open + 1, matchParen(ml, open)).map(([a, b]) => [ml.slice(a, b), cl.slice(a, b)]);
      const tainted = args.some(([a]) => direct2(a));
      if (!tainted || /\bfunction\s+$/.test(ml.slice(0, c.index))) continue;
      if (leaf === "IncrementAsync" ? args.length > 1 && direct2(args[1][0]) : leaf === "TakeDamage") economySinkLine = i + 1;
      else if (leaf === "SetAttribute") {
        if (args[1] && isEcon(args[0][1]) && direct2(args.slice(1).map((a) => a[0]).join(","))) economySinkLine = i + 1;
      } else if (/^_?(?:add|give|grant|award|set|increment|increase|change|update|deposit|adjust)/i.test(leaf) && !ctx.known?.(fn)) {
        // AddCoins(player, amount) / Economy:Give(player, "Coins", amount) in code we can't see
        const last = args[args.length - 1][0];
        if ((isEcon(leaf) || args.some(([, t]) => /^\s*["']/.test(t) && isEcon(t))) && direct2(last)) economySinkLine = i + 1;
      }
    }
    if (economySinkLine !== undefined) {
      economySinkText = cl.trim();
      const used = valueAliases.filter((a) => new RegExp(idRe([a])).test(ml));
      economyComputed = used.length > 0 && used.every((a) => computed.has(a));
    }
  }

  const codeExecLine = firstLine(mlines, new RegExp(`\\b(?:loadstring|require|getfenv|setfenv)\\s*\\(\\s*${ID}`));

  // ---------- client value used as a member name ----------
  let memberCallLine: number | undefined;
  let memberCallOpen = false;
  let memberWriteLine: number | undefined;
  let memberWriteSettings = false;
  const nameListed = enumCompare || tableFind || rv("oneOf");
  const KEY = `\\[\\s*(?:tostring\\s*\\(\\s*)?${DID}\\s*\\)?\\s*\\]`;
  // another table is consulted first: `if not ALLOWED[key] then return end`
  const listedIn = (root: string) =>
    [...maskedBody.matchAll(new RegExp(`(?:\\bif\\b|\\bassert\\s*\\()[^\\n]*?([A-Za-z_][\\w.]*)\\s*${KEY}`, "g"))].some((m) => m[1] !== root);
  if (!nameListed) {
    for (let i = 0; i < mlines.length; i++) {
      const l = mlines[i];
      const call = new RegExp(`([A-Za-z_][\\w.]*)\\s*${KEY}\\s*\\(`).exec(l) ??
        (() => {
          // local action = Actions[name] ... action(player)
          const d = new RegExp(`local\\s+([A-Za-z_]\\w*)\\s*=\\s*([A-Za-z_][\\w.]*)\\s*${KEY}\\s*$`).exec(l);
          return d && new RegExp(`(?<![\\w.:])${d[1]}\\s*\\(`).test(mlines.slice(i + 1).join("\n")) ? ([d[0], d[2]] as unknown as RegExpExecArray) : null;
        })();
      if (call && memberCallLine === undefined && !listedIn(call[1])) {
        const open = /^(?:_G|shared|self|script|module|\w*(?:Service|Manager|Controller|Module|System))$/i.test(call[1]);
        // a plain local table of actions is the allow-list
        if (open) {
          memberCallLine = i + 1;
          memberCallOpen = open;
        }
      }
      const w = new RegExp(`([A-Za-z_][\\w.]*)\\s*${KEY}((?:\\.[A-Za-z_]\\w*)*)\\s*([-+*/]?=)(?!=)\\s*([^\\n]*)`).exec(l) ??
        (() => {
          // local v = leaderstats:FindFirstChild(stat) ... v.Value += 1
          const d = new RegExp(`local\\s+([A-Za-z_]\\w*)\\s*(?::[^=]+)?=\\s*[\\w.:()]*?\\bleaderstats\\s*(?::\\s*(?:FindFirstChild|WaitForChild)\\s*\\(\\s*${DID}\\s*\\)|${KEY})\\s*;?\\s*$`).exec(l);
          return d && new RegExp(`(?<![\\w.])${d[1]}\\.Value\\s*[-+*/]?=(?!=)`).test(mlines.slice(i + 1).join("\n")) ? ([d[0], "leaderstats", "", "+=", ""] as unknown as RegExpExecArray) : null;
        })() ??
        // leaderstats:FindFirstChild(stat).Value += 1
        new RegExp(`(leaderstats)\\s*:\\s*(?:FindFirstChild|WaitForChild)\\s*\\(\\s*${DID}\\s*\\)((?:\\.\\w+)*)\\s*([-+*/]?=)(?!=)\\s*([^\\n]*)`).exec(l);
      if (w && memberWriteLine === undefined && !listedIn(w[1])) {
        const leaf = w[1].split(".").pop()!;
        const settings = /settings?|options?|preferences?|config|keybinds?/i.test(leaf);
        const saved = settings || /^(?:data|playerData|profile|stats|leaderstats|save|saveData)$/i.test(leaf) || /\.Data$/.test(w[1]);
        const clientValue = [name, ...(ctx.clientNames ?? [])].some((n) => new RegExp(idRe([n])).test(w[4]));
        // data.Owned[itemId] = true only records which item; data[key] = value and leaderstats[stat].Value += 1 pick the field
        if (saved && (clientValue || /leaderstats|stats/i.test(leaf) || w[3] !== "=")) {
          memberWriteLine = i + 1;
          memberWriteSettings = settings;
        }
      }
    }
  }

  // DataStores: client value used as the key, or written as the value
  // HttpService:GetAsync(url) is a web request, not a DataStore read
  const dataStoreKeyLine = firstLine(mlines, new RegExp(`(?<![Hh]ttp\\w*\\s*):\\s*(?:GetAsync|SetAsync|UpdateAsync|IncrementAsync|RemoveAsync)\\s*\\(\\s*[^,)]*${ID}`));
  let dataStoreValueLine = firstLine(mlines, new RegExp(`:\\s*SetAsync\\s*\\([^,]+,\\s*[^\\n]*${ID}`));
  if (dataStoreValueLine === undefined) {
    for (let i = 0; i < mlines.length && dataStoreValueLine === undefined; i++) {
      if (!/:\s*UpdateAsync\s*\(/.test(mlines[i])) continue;
      for (let j = i; j < Math.min(mlines.length, i + 15); j++) {
        if (new RegExp(`\\breturn\\b[^\\n]*${ID}`).test(mlines[j])) {
          dataStoreValueLine = j + 1;
          break;
        }
      }
    }
  }

  // ---------- text shown to other players ----------
  const pn2 = playerName ? escapeRe(playerName) : "player";
  const DISPLAY_ATTR = /SetAttribute\s*\(\s*["'`]\w*(?:Name|Text|Title|Bio|Message|Msg|Sign|Tag|Nick|Label|Caption|Status|Motto|Desc|Note|Chat)\w*["'`]/i;
  const textDisplayLine = firstLineWhere(mlines, (l, i) =>
    new RegExp(ID).test(l) &&
    (new RegExp(`\\.(?:Text|ContentText|PlaceholderText|DisplayName|Nickname|PetName)\\s*=(?!=)[^\\n]*${ID}`).test(l) ||
      new RegExp(`:\\s*FireAllClients\\s*\\([^\\n]*${ID}`).test(l) ||
      (new RegExp(`:\\s*FireClient\\s*\\(\\s*([\\w.]+)[^\\n]*${ID}`).test(l) && !new RegExp(`:\\s*FireClient\\s*\\(\\s*${pn2}\\s*,`).test(l)) ||
      (DISPLAY_ATTR.test(lines[i]) && new RegExp(`,[^\\n]*${ID}`).test(l)) ||
      new RegExp(`(?:MessagingService|messaging)\\w*\\s*:\\s*PublishAsync\\s*\\([^\\n]*${ID}`, "i").test(l)),
  );
  /** Used as a number or vector everywhere: not text a player typed. */
  const notText = (kind === undefined && !!annotation && !/\b(?:string|any|unknown)\b/.test(annotation)) || kind === "number" || kind === "boolean" || kind === "vector" || kind === "instance" || vector || numericTypeof || boolName ||
    (kind !== "string" && !STRING_NAME.test(name) && !hasM(`#\\s*${ID}`) && !has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["']string`) && (arith || numericCmp || NUMERIC_NAME.test(name)));
  const textFiltered = notText ||
    has(`(?:FilterStringAsync|FilterStringForBroadcast|GetNonChatStringForBroadcastAsync|GetNonChatStringForUserAsync)\\s*[(,][^\\n]*${ID}`) ||
    has(`(?:SafeText|TextFilter)\\s*[.:]\\s*\\w+\\s*\\(\\s*${ID}`) ||
    has(`\\b\\w*(?:[Ff]ilter|[Cc]ensor|[Ss]anitiz|[Mm]oderat)\\w*\\s*\\(\\s*[^)\\n]*${ID}`);

  // ---------- the client moves its own character ----------
  const CHAR = `(?:${pn2}\\.Character|[Cc]haracter|[Cc]har|HumanoidRootPart|[Rr]oot[Pp]art|\\b[Rr]oot|[Hh]rp)`;
  // CFrame.lookAt(root.Position, root.Position + dir) / CFrame.new(pos, lookAt) only turn the character
  // when the client value is not in the first (position) argument
  const rotationOnly = (l: string) => {
    // CFrame.lookAt(pos, target): the first argument is the position, so a
    // client value only in the second one turns the character, it does not move it.
    // CFrame.new(a, b) is the same only in its two-vector form, so ask for .Position there.
    const m = /CFrame\.(lookAt|new)\s*\(([^,()]*(?:\([^()]*\))?[^,()]*),/.exec(l);
    return !!m && !new RegExp(ID).test(m[2]) && (m[1] === "lookAt" || /\.Position\b/.test(m[2]));
  };
  const positionSinkLine = firstLineWhere(mlines, (l) =>
    !rotationOnly(l) &&
    (new RegExp(`${CHAR}[\\w.:()"']*\\.(?:CFrame|Position)\\s*=(?!=)[^\\n]*${DID}`).test(l) ||
      new RegExp(`${CHAR}[\\w.:()"']*:\\s*(?:PivotTo|MoveTo|SetPrimaryPartCFrame|TranslateBy)\\s*\\([^\\n]*${DID}`).test(l)),
  );

  // ---------- client data in HTTP requests ----------
  let httpUrlLine: number | undefined;
  let httpBodyLine: number | undefined;
  let httpUrlWhole = false;
  // HttpService:GetAsync(url, ...), :RequestAsync({ Url = ... }) or pcall(HttpService.GetAsync, HttpService, url, ...),
  // with arguments that may span several lines
  const idTest = new RegExp(ID);
  const lineAtIdx = (idx: number) => maskedBody.slice(0, idx).split("\n").length;
  for (const c of maskedBody.matchAll(/:\s*(PostAsync|GetAsync|RequestAsync|GetAsyncFullUrl)\s*\(|\bpcall\s*\(\s*[\w.]+\.(PostAsync|GetAsync|RequestAsync)\s*,/g)) {
    const method = c[1] ?? c[2];
    // skip DataStore calls: only HttpService-like receivers or pcall(HttpService.X, ...)
    const before = body.slice(Math.max(0, (c.index ?? 0) - 60), c.index ?? 0);
    if (c[1] && method !== "RequestAsync" && method !== "PostAsync" && !/[Hh]ttp\w*["')\s]*$/.test(before)) continue;
    if (c[2] && !/[Hh]ttp/.test(c[0])) continue;
    const open = (c.index ?? 0) + c[0].lastIndexOf("(");
    const close = matchParen(maskedBody, open);
    const args = splitArgs(maskedBody, open + 1, close);
    const callArgs = c[2] ? args.slice(2) : args;
    if (!callArgs.length) continue;
    let url: [number, number] | undefined;
    if (method === "RequestAsync") {
      const tbl = callArgs[0];
      const m = /\bUrl\s*=\s*/.exec(maskedBody.slice(tbl[0], tbl[1]));
      if (m) {
        const from = tbl[0] + m.index + m[0].length;
        const fields = splitArgs(maskedBody, from, tbl[1]);
        url = [from, fields[0]?.[1] ?? tbl[1]];
      }
    } else url = callArgs[0];
    const urlText = url ? maskedBody.slice(url[0], url[1]).replace(/[{}]\s*$/, "") : "";
    const allText = maskedBody.slice(callArgs[0][0], callArgs[callArgs.length - 1][1]);
    if (url && idTest.test(urlText)) {
      httpUrlLine ??= lineAtIdx(url[0] + (urlText.length - urlText.trimStart().length));
      if (new RegExp(`^\\s*\\(?\\s*${ID}`).test(urlText)) httpUrlWhole = true;
    } else if (idTest.test(allText)) {
      const at = callArgs[0][0] + allText.search(idTest);
      httpBodyLine ??= lineAtIdx(at);
    }
  }
  const httpLine = httpUrlLine ?? httpBodyLine;
  const urlSafe =
    has(`UrlEncode\\s*\\(\\s*${ID}`) ||
    has(`(?:string\\.match\\s*\\(\\s*${ID}\\s*,|${ID}\\s*:\\s*match\\s*\\()\\s*["']\\^[^"'\\n]*\\$["']`) ||
    rv("number") ||
    has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*~=\\s*["']number["']`);

  return {
    name,
    annotation,
    aliases,
    used,
    // arithmetic on something read from an Instance (`node.Position`) doesn't make the argument a number
    numeric: numeric && !(instancey && !numericTypeof && (!arith || (kind !== "number" && isA))),
    vector,
    stringy,
    tabley,
    instancey,
    typeChecked,
    coerced,
    nanChecked,
    lowerBound,
    upperBound,
    lengthChecked,
    ownershipChecked,
    proximityChecked,
    whitelisted: whitelisted || rvWhitelisted,
    delegated,
    economySinkLine,
    economySinkText,
    economyComputed,
    numericSinkLine,
    numericSinkText: numericSinkLine ? lines[numericSinkLine - 1].trim() : undefined,
    loopBoundLine,
    instanceMutationLine,
    instanceMutationText,
    instanceMutationChild,
    instanceReadLine,
    stringSinkLine,
    stringSinkText: stringSinkLine ? lines[stringSinkLine - 1].trim() : undefined,
    tableIterLine,
    tableStoreLine,
    codeExecLine,
    codeExecChild: codeExecLine !== undefined && !new RegExp(`\\b(?:loadstring|require|getfenv|setfenv)\\s*\\(\\s*${ID}\\s*[),]`).test(mlines[codeExecLine - 1]) && !/loadstring|[gs]etfenv/.test(mlines[codeExecLine - 1]),
    codeExecText: codeExecLine ? lines[codeExecLine - 1].trim() : undefined,
    memberCallLine,
    memberCallText: memberCallLine ? lines[memberCallLine - 1].trim() : undefined,
    memberCallOpen,
    memberWriteLine,
    memberWriteText: memberWriteLine ? lines[memberWriteLine - 1].trim() : undefined,
    memberWriteSettings,
    dataStoreKeyLine,
    dataStoreKeyText: dataStoreKeyLine ? lines[dataStoreKeyLine - 1].trim() : undefined,
    dataStoreValueLine,
    dataStoreValueText: dataStoreValueLine ? lines[dataStoreValueLine - 1].trim() : undefined,
    textDisplayLine,
    textDisplayText: textDisplayLine ? lines[textDisplayLine - 1].trim() : undefined,
    textFiltered,
    positionSinkLine,
    positionSinkText: positionSinkLine ? lines[positionSinkLine - 1].trim() : undefined,
    httpUrlLine,
    httpBodyLine,
    httpText: httpLine ? lines[httpLine - 1].trim() : undefined,
    httpUrlWhole,
    urlSafe,
  };
}
