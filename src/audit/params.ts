import { escapeRe, matchParen } from "../luau/lex.js";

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
  numericSinkLine?: number;
  numericSinkText?: string;
  loopBoundLine?: number;
  instanceMutationLine?: number;
  instanceMutationText?: string;
  instanceReadLine?: number;
  stringSinkLine?: number;
  stringSinkText?: string;
  tableIterLine?: number;
  tableStoreLine?: number;
  codeExecLine?: number;
  codeExecText?: string;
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

export const ECON_WORDS =
  "coin|cash|money|gold|gem|point|xp|exp|balance|credit|token|score|kill|win|level|reward|diamond|buck|currency|stat|crystal|shard|soul|rebirth";
const ECON_RE = new RegExp(`(${ECON_WORDS})`, "i");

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
export function collectAliases(name: string, maskedBody: string, playerName: string | undefined, lookups?: Set<string>): string[] {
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
      if (/^\s*(?:typeof|type)\s*\(/.test(rhs) || /[=~]=|[<>]/.test(rhs.replace(/->/g, ""))) {
        if (!/^\s*(?:tonumber|math\.|[A-Za-z_][\w.]*\s*:\s*FindFirstChild)/.test(rhs)) continue;
      }
      const isLookup = new RegExp(`:\\s*(?:FindFirstChild|WaitForChild|FindFirstChildOfClass|FindFirstAncestor)\\w*\\s*\\(\\s*(?:tostring\\s*\\(\\s*)?${ids}`).test(rhs);
      for (const lhs of m[1].split(",")) {
        const nm = lhs.split(":")[0].trim();
        if (nm && !aliases.has(nm) && nm !== playerName) {
          aliases.add(nm);
          if (isLookup) lookups?.add(nm);
          changed = true;
        }
      }
    }
  }
  return [...aliases];
}

/** Top-level comma-separated argument ranges of masked[from, to). */
function splitArgs(masked: string, from: number, to: number): [number, number][] {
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

export function analyzeParam(
  name: string,
  annotation: string | undefined,
  body: string,
  maskedBody: string,
  playerName: string | undefined,
): ParamFacts {
  const lookups = new Set<string>();
  const aliases = collectAliases(name, maskedBody, playerName, lookups);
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
  const whitelisted = tableLookup || enumCompare || tableFind || ownedLookup || serverResolved;

  // RemoteGuard's RemoteValidator module (and the same API under the name `Validator`)
  const rvMethods = new Set<string>();
  for (const vm of body.matchAll(new RegExp(`\\b(?:RemoteValidator|Validator)\\s*\\.\\s*(\\w+)\\s*\\(\\s*${ID}`, "g"))) rvMethods.add(vm[1]);
  // SafeText.forBroadcast/forUser type-check, length-check and filter the text
  if (new RegExp(`\\bSafeText\\s*\\.\\s*for\\w+\\s*\\(\\s*${ID}`).test(body)) rvMethods.add("string");
  const rv = (...names: string[]) => names.some((n) => rvMethods.has(n));
  const rvWhitelisted = rv("oneOf");
  const typeChecked = typeofCheck || isA || validatorLib || coerced || whitelisted || rvWhitelisted || getPlayerFrom || !!delegated || rvMethods.size > 0;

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
  if (has(`math\\.clamp\\s*\\(\\s*${ID}`)) lowerBound = upperBound = true;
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
  const vector =
    has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["'](?:Vector3|Vector2|CFrame)`) ||
    hasM(`${ID}\\.(?:Magnitude|Unit|X|Y|Z|Position|LookVector)\\b`) ||
    hasM(`(?:CFrame|Vector3|Vector2)\\.\\w+\\s*\\([^)]*${ID}`) ||
    hasM(`\\.(?:CFrame|Position|Velocity|AssemblyLinearVelocity)\\s*=\\s*${ID}`);
  const numericTypeof = has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["']number`);
  const numericSinkLine = firstLineWhere(mlines, (l) =>
    new RegExp(ID).test(l) &&
    (/\.(WalkSpeed|JumpPower|JumpHeight|Health|MaxHealth|CFrame|Position|Size|Velocity|AssemblyLinearVelocity|Transparency|Volume|PlaybackSpeed|Value)\s*[-+]?=(?!=)/.test(l) ||
      /:(TakeDamage|PivotTo|MoveTo|SetPrimaryPartCFrame|ApplyImpulse)\s*\(/.test(l) ||
      /\b(?:task\.)?wait\s*\(/.test(l) ||
      /string\.rep\s*\(/.test(l) ||
      /\btable\.create\s*\(/.test(l)),
  );
  const loopBoundLine = firstLine(mlines, new RegExp(`\\bfor\\s+\\w+\\s*=\\s*[^,]+,\\s*${ID}`));
  const numeric =
    used && (arith || numericCmp || numericTypeof || vector || loopBoundLine !== undefined ||
      (numericSinkLine !== undefined && !/string\.rep/.test(mlines[numericSinkLine - 1])) ||
      has(`tonumber\\s*\\(\\s*${ID}`) || NUMERIC_NAME.test(name));

  const instMethodRe = new RegExp(`${ID}(?:\\.[A-Z]\\w*)*\\s*:\\s*(\\w+)\\s*\\(`, "g");
  let instanceMethod = false;
  let instanceMutationLine: number | undefined;
  let instanceMutationText: string | undefined;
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
      INSTANCE_NAME.test(name)) && !vector;
  const instanceReadLine = instancey ? firstLine(mlines, new RegExp(`${ID}\\s*[.:]`)) : undefined;

  const stringy =
    used && (hasM(`${ID}\\s*:\\s*(?:${[...STRING_METHODS].join("|")})\\s*\\(`) ||
      hasM(`\\.\\.\\s*${ID}|${ID}\\s*\\.\\.`) ||
      has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["']string`) ||
      has(`(?:FindFirstChild|WaitForChild|GetAsync|SetAsync)\\s*\\(\\s*${ID}`) ||
      enumCompare || STRING_NAME.test(name));
  const stringSinkLine = firstLineWhere(mlines, (l) =>
    new RegExp(ID).test(l) &&
    (/\.(Name|Text|Title|Message)\s*=(?!=)/.test(l) ||
      /:(SetAttribute|SetAsync|UpdateAsync|PublishAsync|FireAllClients|FireClient)\s*\(/.test(l) ||
      /\b(print|warn|error)\s*\(/.test(l) ||
      /string\.(rep|format)\s*\(/.test(l)),
  );

  const tableIterLine = firstLine(mlines, new RegExp(`(?:\\bi?pairs\\s*\\(\\s*${ID}\\s*\\)|\\bin\\s+${ID}\\s+do\\b|table\\.(?:unpack|concat|sort)\\s*\\(\\s*${ID})`));
  const tableStoreLine = firstLine(mlines, new RegExp(`(?:SetAsync|UpdateAsync|SetAttribute)\\s*\\([^\\n]*,\\s*${ID}\\s*\\)`));
  const tabley =
    used && (tableIterLine !== undefined || hasM(`${ID}\\s*\\[`) || hasM(`${ID}\\.[a-z]\\w*`) ||
      has(`typeof\\s*\\(\\s*${ID}\\s*\\)\\s*[=~]=\\s*["']table`) || TABLE_NAME.test(name));

  // economy sink: client-controlled value written into currency / stats / data
  let economySinkLine: number | undefined;
  let economySinkText: string | undefined;
  for (let i = 0; i < mlines.length && economySinkLine === undefined; i++) {
    const ml = mlines[i];
    const cl = lines[i];
    const assign = /(?<![=~<>])([-+*/]?=)(?!=)/.exec(ml);
    const idAfterAssign = assign ? new RegExp(ID).test(ml.slice(assign.index + assign[0].length)) : false;
    const lhs = assign ? cl.slice(0, assign.index) : "";
    const isLookupOnly = new RegExp(`\\[\\s*${ID}\\s*\\]`).test(ml) && !new RegExp(`${ID}(?!\\s*\\])`).test(ml.replace(new RegExp(`\\[\\s*${ID}\\s*\\]`, "g"), "[]"));
    if (idAfterAssign && !isLookupOnly && (ECON_RE.test(lhs) || /leaderstats/i.test(cl)) && !/^\s*local\b/.test(cl)) {
      economySinkLine = i + 1;
    } else if (new RegExp(`(?:IncrementAsync|TakeDamage)\\s*\\([^\\n]*${ID}`).test(ml)) {
      economySinkLine = i + 1;
    } else if (new RegExp(`SetAttribute\\s*\\(\\s*["'\`](?:[^"'\`]*)["'\`]\\s*,[^\\n]*${ID}`).test(cl) && ECON_RE.test(cl.split(",")[0])) {
      economySinkLine = i + 1;
    } else if (idAfterAssign && /\.Health\s*[-+]?=/.test(ml)) {
      economySinkLine = i + 1;
    }
    if (economySinkLine !== undefined) economySinkText = cl.trim();
  }

  const codeExecLine = firstLine(mlines, new RegExp(`\\b(?:loadstring|require|getfenv|setfenv)\\s*\\(\\s*${ID}`));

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
  const textFiltered =
    has(`(?:FilterStringAsync|FilterStringForBroadcast|GetNonChatStringForBroadcastAsync|GetNonChatStringForUserAsync|GetChatForUserAsync)\\s*[(,][^\\n]*${ID}`) ||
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
    numeric: numeric && !(instancey && !arith && !numericTypeof),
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
    numericSinkLine,
    numericSinkText: numericSinkLine ? lines[numericSinkLine - 1].trim() : undefined,
    loopBoundLine,
    instanceMutationLine,
    instanceMutationText,
    instanceReadLine,
    stringSinkLine,
    stringSinkText: stringSinkLine ? lines[stringSinkLine - 1].trim() : undefined,
    tableIterLine,
    tableStoreLine,
    codeExecLine,
    codeExecText: codeExecLine ? lines[codeExecLine - 1].trim() : undefined,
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
