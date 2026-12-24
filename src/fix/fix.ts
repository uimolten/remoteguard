import { auditHandler, auditRemote, expectedType, findDecrements } from "../audit/audit.js";
import type { ParamFacts } from "../audit/params.js";
import { escapeRe } from "../luau/lex.js";
import { extractHandlers, remoteLeaf, selectHandlers, type Handler } from "../luau/handlers.js";
import { MODULE_INSTALL, requireLine, type ModuleName } from "../modules.js";
import { type Finding, type Severity, SEVERITY_RANK } from "../types.js";
import { unifiedDiff } from "./diff.js";

export interface FixOptions {
  remote_name?: string;
  /** Only fix these findings (matched by rule + param). Default: audit the code and fix everything at or above min_severity. */
  findings?: Pick<Finding, "rule" | "param" | "severity">[];
  min_severity?: Severity;
  file?: string;
}

export interface AppliedChange {
  rule: string;
  param?: string;
  change: string;
}

export interface ManualStep {
  rule: string;
  severity: Severity;
  param?: string;
  title: string;
  todo: string;
}

export interface FixResult {
  changed: boolean;
  patched_code: string;
  diff: string;
  applied: AppliedChange[];
  /** Things the patch could not do safely on its own. */
  manual: ManualStep[];
  modules_needed: ModuleName[];
  module_install?: string;
  /** Re-audit of the patched code. */
  remaining: { summary: Record<Severity, number>; high_or_critical: { rule: string; param?: string; title: string }[] };
  notes: string[];
}

interface Edit {
  at: number;
  del: number;
  text: string;
}

const upper = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^A-Za-z0-9]+/g, "_").toUpperCase();
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const COMBAT = /^(target|victim|enemy|character|char|npc|humanoid|hit|hitpart|other|mob|monster|opponent)$/i;
const PLAYER_TARGET = /player|plr/i;
const PRICE_LIKE = /price|cost|value|worth|sale/i;
const INTEGERISH = /count|qty|quantity|amount|amt|num|index|idx|slot|level|lvl|gems|coins|n$/i;

function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") out.push(i + 1);
  return out;
}

function indentAt(code: string, lineStart: number): string {
  return /^[ \t]*/.exec(code.slice(lineStart))![0];
}

/** First non-comment, non-blank line (where require lines go). */
function topInsertPoint(code: string): number {
  const starts = lineStarts(code);
  for (const s of starts) {
    const line = code.slice(s, code.indexOf("\n", s) === -1 ? code.length : code.indexOf("\n", s));
    if (!line.trim() || line.trim().startsWith("--")) continue;
    return s;
  }
  return 0;
}

/**
 * Windows checkouts and Studio exports often use CRLF. Patch on LF text, then give the
 * patched code and the diff back with the file's own line endings so `git apply` still works.
 */
/**
 * The line where the block around `target` first changes something. A balance check belongs before it:
 * `giveSword(plr); if coins < 50 then return end; coins -= 50` would hand out free swords.
 * Undefined when a value the subtraction needs is only read after that point.
 */
function firstEffect(body: string, target: number): number | undefined {
  const lines = body.split("\n");
  const indent = (l: string) => /^\s*/.exec(l)![0].length;
  const own = indent(lines[target]);
  let top = target;
  while (top > 0 && (!lines[top - 1].trim() || indent(lines[top - 1]) >= own)) top--;
  const names = new Set(lines[target].match(/[A-Za-z_]\w*/g) ?? []);
  let effect = target;
  for (let i = top; i < target; i++) {
    const l = lines[i].trim();
    if (!l || indent(lines[i]) > own || /^(?:local\b|return\b|end\b|else|\)|\})/.test(l)) continue;
    // cooldown stamps and debounce flags give nothing away
    if (/=\s*(?:os\.clock|os\.time|tick|time|workspace:GetServerTimeNow|DateTime\.now)\s*\(|=\s*(?:true|false|nil)\s*;?$/.test(l)) continue;
    if (/^if\b/.test(l)) {
      // a guard: nothing inside but a return
      let e = i;
      if (!/\bend\b/.test(l)) while (e + 1 < target && indent(lines[e + 1]) > own) e++;
      const inside = lines.slice(i, e + 1).join("\n").replace(/^[\s\S]*?\bthen\b/, "");
      if (/^\s*return\b/.test(inside) || /^\s*(?:warn|print)\s*\([^\n]*\n?\s*return\b/.test(inside)) continue;
    }
    effect = i;
    break;
  }
  for (let i = effect; i < target; i++) {
    const m = /^\s*local\s+([\w\s,]+)/.exec(lines[i]);
    if (m && m[1].split(",").some((n) => names.has(n.trim()))) return undefined;
  }
  return effect;
}

export function suggestFix(code: string, opts: FixOptions = {}): FixResult {
  if (!code.includes("\r\n")) return suggestFixLf(code, opts);
  const r = suggestFixLf(code.replace(/\r\n/g, "\n"), opts);
  const crlf = (t: string) => t.replace(/\r?\n/g, "\r\n");
  return { ...r, patched_code: r.changed ? crlf(r.patched_code) : code, diff: r.diff ? crlf(r.diff) : r.diff };
}

function suggestFixLf(code: string, opts: FixOptions): FixResult {
  const min = opts.min_severity ?? "medium";
  const extracted = extractHandlers(code);
  const handlers = (opts.remote_name ? selectHandlers(extracted, opts.remote_name) : extracted.handlers).filter((h) => !h.file);
  const edits: Edit[] = [];
  const applied: AppliedChange[] = [];
  const manual: ManualStep[] = [];
  const modules = new Set<ModuleName>();
  const declared = new Set<string>();
  const notes: string[] = [];
  const decls = new Map<number, string[]>(); // wireStart -> declaration lines

  const wanted = (f: Finding) => {
    if (SEVERITY_RANK[f.severity] < SEVERITY_RANK[min]) return false;
    if (!opts.findings) return true;
    return opts.findings.some((g) => g.rule === f.rule && (g.param ?? "") === (f.param ?? ""));
  };
  // declarations go above the handler: above its function definition when that comes before the
  // wiring (named/module functions), otherwise above the statement that connects it
  const declAt = (h: Handler) => {
    if (h.fnStart < h.wireStart) {
      const nl = code.lastIndexOf("\n", h.fnStart - 1) + 1;
      return nl;
    }
    return h.wireStart;
  };
  const declare = (h: Handler, name: string, line: string) => {
    if (declared.has(name) || new RegExp(`\\blocal\\s+${escapeRe(name)}\\b`).test(code)) return;
    declared.add(name);
    const at = declAt(h);
    const list = decls.get(at) ?? [];
    list.push(line);
    decls.set(at, list);
  };

  for (const h of handlers) {
    if (h.kind === "Unknown" && !h.params.length) continue;
    const remote = opts.remote_name ?? (h.kind === "Receipt" ? "ProcessReceipt" : remoteLeaf(h.remoteExpr) || "Remote");
    const report = auditHandler(h, remote, extracted.clean, extracted.resolver);
    const findings = report.findings.filter(wanted);
    if (!findings.length) continue;

    const bodyLines = h.body.split("\n");
    const bodyLineStarts: number[] = [];
    {
      let off = h.bodyStart;
      for (const l of bodyLines) {
        bodyLineStarts.push(off);
        off += l.length + 1;
      }
    }
    const firstBodyLine = bodyLines.findIndex((l, i) => i > 0 && l.trim().length > 0);
    const oneLiner = firstBodyLine === -1 || bodyLines[0].trim().length > 0;
    const wireIndent = indentAt(code, declAt(h));
    const ind = oneLiner ? wireIndent + "\t" : indentAt(code, bodyLineStarts[firstBodyLine]);
    const guards: string[] = [];
    const ret = h.kind === "Receipt" ? "return Enum.ProductPurchaseDecision.NotProcessedYet" : "return";
    const rulesFor = (p?: string) => new Set(findings.filter((f) => f.param === p).map((f) => String(f.rule)));
    const commentOut = (bodyLine: number, why: string) => {
      const at = bodyLineStarts[bodyLine];
      const lineText = bodyLines[bodyLine];
      const lead = /^[ \t]*/.exec(lineText)![0];
      edits.push({ at, del: lineText.length, text: `${lead}-- RemoteGuard: ${why}\n${lead}-- ${lineText.trim()}` });
    };

    // ---------------- ProcessReceipt ----------------
    if (h.kind === "Receipt") {
      const info = h.params[0]?.name ?? "receiptInfo";
      for (const f of findings) {
        if (f.rule === "RECEIPT_PLAYER_NOT_VERIFIED") {
          const idx = bodyLines.findIndex((l) => /^\s*local\s+(player|plr|buyer|p)\s*=/.test(l));
          const lookup = `game:GetService("Players"):GetPlayerByUserId(${info}.PlayerId)`;
          if (idx >= 0) {
            const m = /^(\s*local\s+(\w+)\s*=\s*)(.*)$/.exec(bodyLines[idx])!;
            edits.push({ at: bodyLineStarts[idx] + m[1].length, del: m[3].length, text: lookup });
            if (!new RegExp(`not\\s+${m[2]}\\b`).test(h.body)) {
              edits.push({ at: bodyLineStarts[idx] + bodyLines[idx].length, del: 0, text: `\n${indentAt(code, bodyLineStarts[idx])}if not ${m[2]} then ${ret} end` });
            }
            applied.push({ rule: f.rule, change: `Buyer now comes from ${lookup} (was \`${m[3].trim()}\`).` });
          } else {
            guards.push(`local player = ${lookup}`, `if not player then ${ret} end`);
            applied.push({ rule: f.rule, change: `Look up the buyer with ${lookup}; unknown buyer -> NotProcessedYet.` });
          }
        } else if (f.rule === "RECEIPT_NO_PRODUCT_CHECK") {
          declare(h, "PRODUCTS", `${wireIndent}local PRODUCTS = {\n${wireIndent}\t-- TODO(RemoteGuard): list every developer product this callback grants, e.g. [123456] = true\n${wireIndent}}`);
          guards.push(`if not PRODUCTS[${info}.ProductId] then ${ret} end`);
          applied.push({ rule: f.rule, change: "Only products listed in PRODUCTS are granted; others return NotProcessedYet." });
          manual.push({ rule: f.rule, severity: f.severity, title: f.title, todo: "Fill in PRODUCTS, and grant a different reward per product id if you sell more than one." });
        } else {
          manual.push({
            rule: String(f.rule), severity: f.severity, title: f.title,
            todo: f.rule === "RECEIPT_GRANTED_BEFORE_SAVE"
              ? "Save the grant before returning PurchaseGranted: use SafeDataStore:update (UpdateAsync + pcall + retries) and return NotProcessedYet if it fails. See the SafeDataStore module."
              : f.fix ?? f.detail,
          });
          if (f.rule === "RECEIPT_GRANTED_BEFORE_SAVE") modules.add("SafeDataStore");
        }
      }
      if (guards.length) edits.push({ at: h.paramsClose + 1, del: 0, text: "\n" + guards.map((g) => ind + g).join("\n") + (oneLiner ? "\n" + ind : "") });
      continue;
    }

    // ---------------- remote handlers ----------------
    let player = h.params[0]?.name ?? "player";
    const DATA_NAME = /^(amount|amt|price|cost|qty|quantity|count|num|number|value|val|item|itemname|itemid|id|name|text|msg|message|data|args|payload|info|target|part|tool|position|pos|direction|dir|speed|damage|key|code|choice|option|settings|items|list)$/i;
    const flagged = findings.find((f) => f.rule === "MISSING_PLAYER_PARAM");
    // only when the first parameter is clearly a data name; otherwise it may really be the player under an unusual name
    const missingPlayer = flagged && DATA_NAME.test(h.params[0]?.name ?? "") ? flagged : undefined;
    if (flagged && !missingPlayer) {
      manual.push({ rule: "MISSING_PLAYER_PARAM", severity: flagged.severity, param: flagged.param, title: flagged.title, todo: `If \`${flagged.param}\` is meant to be the player, rename it to \`player\`. If it is meant to be data the client sends, add \`player\` before it.` });
    }
    if (missingPlayer) {
      edits.push({ at: h.paramsOpen + 1, del: 0, text: "player, " });
      player = "player";
      applied.push({ rule: "MISSING_PLAYER_PARAM", change: "Added `player` as the first parameter (Roblox always passes the firing Player first)." });
      const was = h.params[0]?.name;
      if (was) manual.push({ rule: "MISSING_PLAYER_PARAM", severity: missingPlayer.severity, param: was, title: `Check uses of \`${was}\``, todo: `Before this patch \`${was}\` held the Player. Wherever the body used it as the player (e.g. as a cooldown key), change it to \`player\`.` });
    }
    const facts: ParamFacts[] = missingPlayer
      ? auditHandler({ ...h, params: [{ name: "player" }, ...h.params] }, remote, extracted.clean).facts
      : report.facts;
    const paramIndex = (name: string) => h.params.findIndex((p) => p.name === name);
    const renameParam = (name: string, to: string) => {
      const i = paramIndex(name);
      if (i < 0) return;
      const raw = code.slice(h.paramsOpen + 1, h.paramsClose);
      const re = new RegExp(`(^|,)(\\s*)${escapeRe(name)}(?![\\w])`);
      const m = re.exec(raw);
      if (m) edits.push({ at: h.paramsOpen + 1 + m.index + m[1].length + m[2].length, del: name.length, text: to });
    };
    const leaf = lowerFirst(remote.replace(/[^A-Za-z0-9]/g, "")) || "remote";
    const useValidator = () => modules.add("RemoteValidator");

    for (const f of facts) {
      const rules = rulesFor(f.name);
      if (!rules.size) continue;
      const p = f.name;
      const t = expectedType(f);
      let guarded = false;

      if (rules.has("CODE_EXECUTION") && f.codeExecLine !== undefined) {
        commentOut(f.codeExecLine - 1, "removed: this ran code sent by the client. Map commands to a fixed table of server functions instead.");
        applied.push({ rule: "CODE_EXECUTION", param: p, change: "Commented out the line that ran client-sent code." });
        manual.push({ rule: "CODE_EXECUTION", severity: "critical", param: p, title: "Client code execution removed", todo: "If you need admin commands, map a command name to a fixed table of server functions and check admins by UserId." });
        continue;
      }

      // client chooses whose save is touched: use the caller's own key
      if (rules.has("CLIENT_DATASTORE_WRITE") && f.dataStoreKeyLine !== undefined) {
        const i = f.dataStoreKeyLine - 1;
        const line = bodyLines[i];
        const call = /(:\s*\w+Async\s*\()([^,)]*)/.exec(line);
        if (call) {
          const keyStart = call.index + call[1].length;
          const newKey = call[2].replace(new RegExp(`(?<![\\w.])${escapeRe(p)}(?![\\w])`, "g"), `${player}.UserId`);
          edits.push({ at: bodyLineStarts[i] + keyStart, del: call[2].length, text: newKey });
          applied.push({ rule: "CLIENT_DATASTORE_WRITE", param: p, change: `The DataStore key now uses ${player}.UserId instead of the client's \`${p}\`.` });
          guarded = true;
        }
      }

      // client-controlled economy values
      const trusted = findings.find((x) => x.param === p && (x.rule === "TRUSTED_CLIENT_VALUE" || (x.rule === "CLIENT_DATASTORE_WRITE" && f.dataStoreValueLine !== undefined && (f.numeric || /coin|cash|gold|gem|money/i.test(p)))));
      if (trusted && !guarded) {
        const sinkLine = trusted.rule === "CLIENT_DATASTORE_WRITE" ? f.dataStoreValueLine : f.economySinkLine;
        const sinkText = sinkLine ? bodyLines[sinkLine - 1] : "";
        const idParam = facts.find((o) => o.name !== p && o.used && (o.whitelisted || o.stringy) && !o.instancey)?.name;
        const directSet = new RegExp(`^\\s*[\\w.\\[\\]"':]+\\s*=\\s*${escapeRe(p)}\\s*$`).test(sinkText) || trusted.rule === "CLIENT_DATASTORE_WRITE";
        const decrementUses = findDecrements(h.body).some((d) => new RegExp(`(?<![\\w.])(?:${f.aliases.map(escapeRe).join("|")})(?![\\w])`).test(d.text));
        const pureGain = !decrementUses && /\+=|=\s*[\w.]+\s*\+|\*/.test(sinkText) || /TakeDamage|Health/.test(sinkText);

        if (PRICE_LIKE.test(p) && idParam) {
          const existing = new RegExp(`(?:^|\\n)\\s*(?:local\\s+)?([A-Z][A-Z0-9_]*(?:PRICE|COST|VALUE|WORTH)S?[A-Z0-9_]*)\\s*=\\s*\\{`).exec(code)?.[1];
          const table = existing ?? `${upper(p.replace(/^(sale|sell)/i, "sell"))}S`.replace(/_?VALUES$/, "_PRICES");
          if (!existing) declare(h, table, `${wireIndent}local ${table} = {\n${wireIndent}\t-- TODO(RemoteGuard): the server's price for each ${idParam}, e.g. Sword = 50\n${wireIndent}}`);
          renameParam(p, `_client${capFirst(p)}`);
          guards.push(`local ${p} = ${table}[${idParam}] -- the server decides the price, not the client`, `if ${p} == nil then ${ret} end`);
          applied.push({ rule: String(trusted.rule), param: p, change: `\`${p}\` is now looked up on the server in ${table}[${idParam}]; the client's value is ignored.` });
          if (!existing) manual.push({ rule: String(trusted.rule), severity: trusted.severity, param: p, title: `Fill in ${table}`, todo: `Add every ${idParam} and its price to ${table}. Until then nothing can be bought.` });
        } else if (directSet) {
          commentOut(sinkLine! - 1, `the client must not set this value. Keep it on the server and change it with server-decided amounts.`);
          applied.push({ rule: String(trusted.rule), param: p, change: `Commented out \`${sinkText.trim()}\`: the client was setting the value directly.` });
          manual.push({ rule: String(trusted.rule), severity: trusted.severity, param: p, title: `Server must own \`${p}\``, todo: `Remove this remote or change it so the server computes the new value itself (e.g. from a timer, a round result or a purchase). Clients should never report their own ${p}.` });
        } else if (pureGain) {
          const constName = upper(/mult/i.test(p) ? `${p}` : /dmg|damage/i.test(p) ? "DAMAGE" : `${leaf}_${p}`);
          const dflt = /mult|streak/i.test(p) ? "1" : "10";
          declare(h, constName, `${wireIndent}local ${constName} = ${dflt} -- TODO(RemoteGuard): the value the server should use`);
          renameParam(p, `_client${capFirst(p)}`);
          guards.push(`local ${p} = ${constName} -- decided by the server, not the client`);
          applied.push({ rule: String(trusted.rule), param: p, change: `\`${p}\` is now the server constant ${constName}; the client's value is ignored.` });
          manual.push({ rule: String(trusted.rule), severity: trusted.severity, param: p, title: `Set ${constName}`, todo: `Set ${constName} to the amount the server should give (it may depend on game state the server tracks, like the player's real streak or weapon).` });
        } else {
          const max = `MAX_${upper(p)}`;
          declare(h, max, `${wireIndent}local ${max} = 1000 -- TODO(RemoteGuard): the largest ${p} a player should be able to send`);
          useValidator();
          guards.push(`if not RemoteValidator.number(${p}, 1, ${max}, true) then ${ret} end`);
          applied.push({ rule: String(trusted.rule), param: p, change: `\`${p}\` must be a whole number from 1 to ${max} (rejects NaN, infinity, negatives and fractions).` });
        }
        guarded = true;
      }

      // player text shown to others: filter it where it is shown
      if (!guarded && rules.has("TEXT_NOT_FILTERED")) {
        modules.add("SafeText");
        const capM = new RegExp(`#\\s*${escapeRe(p)}\\s*(>=?)\\s*(\\d+)`).exec(h.body);
        let cap: string;
        if (capM) cap = String(Number(capM[2]) - (capM[1] === ">=" ? 1 : 0));
        else {
          cap = `MAX_${upper(p)}_LENGTH`;
          declare(h, cap, `${wireIndent}local ${cap} = 100 -- TODO(RemoteGuard): the longest ${p} you allow`);
        }
        const filterLines = [
          `${p} = SafeText.forBroadcast(${p}, ${player}, ${cap}) -- TextService filter; nil if not a string, too long, or filtering failed`,
          `if not ${p} then ${ret} end`,
        ];
        // filter right before the text is shown, so cooldowns and other checks above still run first
        const i = (f.textDisplayLine ?? 0) - 1;
        const line = i > 0 ? bodyLines[i] : "";
        const prev = i > 0 ? bodyLines.slice(0, i).reverse().find((l) => l.trim().length > 0) ?? "" : "";
        const ownStatement =
          !oneLiner && i > 0 &&
          !/^\s*(elseif|else|until|end|then|and|or)\b/.test(line) &&
          !/(=|,|\(|\{|\.\.|\band|\bor)\s*$/.test(prev.replace(/--.*$/, "").trimEnd());
        if (ownStatement) {
          const lead = indentAt(code, bodyLineStarts[i]);
          edits.push({ at: bodyLineStarts[i], del: 0, text: filterLines.map((l) => lead + l).join("\n") + "\n" });
        } else guards.push(...filterLines);
        applied.push({ rule: "TEXT_NOT_FILTERED", param: p, change: `\`${p}\` now goes through SafeText.forBroadcast (TextService:FilterStringAsync + GetNonChatStringForBroadcastAsync) before it is shown, and is dropped if it is not a string, is longer than ${cap}, or filtering fails.` });
        if (/SetAsync|UpdateAsync|DataStore/.test(code)) {
          manual.push({ rule: "TEXT_NOT_FILTERED", severity: "medium", param: p, title: `Refilter saved \`${p}\``, todo: `If this text is saved and shown again in a later session, filter it again when you load it (filter results change over time). Store the raw text and filter on display.` });
        }
        guarded = true;
      }

      // the client moves its own character: only allow short moves from where it is now
      if (!guarded && rules.has("CLIENT_SETS_POSITION")) {
        const finding = findings.find((x) => x.param === p && x.rule === "CLIENT_SETS_POSITION")!;
        const isCF =
          /CFrame/.test(f.annotation ?? "") ||
          new RegExp(`typeof\\s*\\(\\s*${escapeRe(p)}\\s*\\)\\s*[~=]=\\s*["']CFrame`).test(h.body) ||
          /^(cf|cframe)/i.test(p);
        const isV3 = !isCF && (t === "Vector3" || /Vector3/.test(f.annotation ?? ""));
        if (isCF || isV3) {
          useValidator();
          const dist = `MAX_${upper(p)}_DISTANCE`;
          declare(h, dist, `${wireIndent}local ${dist} = 20 -- TODO(RemoteGuard): how far from the character's current position ${p} may be, in studs`);
          guards.push(
            `local rgRoot = ${player}.Character and ${player}.Character:FindFirstChild("HumanoidRootPart")`,
            `if not ${isCF ? `RemoteValidator.cframe(${p})` : `RemoteValidator.vector3(${p}, 1e6)`} or not rgRoot or (${isCF ? `${p}.Position` : p} - rgRoot.Position).Magnitude > ${dist} then ${ret} end`,
          );
          applied.push({ rule: "CLIENT_SETS_POSITION", param: p, change: `\`${p}\` must be a finite ${isCF ? "CFrame" : "Vector3"} within ${dist} studs of where the character is now.` });
          guarded = true;
        }
        manual.push({
          rule: "CLIENT_SETS_POSITION", severity: isCF || isV3 ? "medium" : finding.severity, param: p,
          title: `Let the server pick the destination for \`${p}\``,
          todo: `${isCF || isV3 ? "A distance limit still lets an exploiter hop through thin walls within that range. " : ""}Best: have the client send a checkpoint or destination id and look the CFrame up on the server (e.g. CHECKPOINTS[id]), checking the player has unlocked it. For walking speed, flying and noclip in general, run the MovementGuard module on the server.`,
        });
      }

      // the client names a function or a data field: only allow names on a list
      if (rules.has("CLIENT_CHOSEN_MEMBER")) {
        const list = `ALLOWED_${upper(p)}`;
        declare(h, list, `${wireIndent}local ${list} = {\n${wireIndent}\t-- TODO(RemoteGuard): every ${p} a player may send, e.g. ["Example"] = true\n${wireIndent}}`);
        guards.push(`if typeof(${p}) ~= "string" or not ${list}[${p}] then ${ret} end`);
        applied.push({ rule: "CLIENT_CHOSEN_MEMBER", param: p, change: `Only names listed in ${list} are accepted; anything else is dropped.` });
        manual.push({ rule: "CLIENT_CHOSEN_MEMBER", severity: "medium", param: p, title: `Fill in ${list}`, todo: `List the names players may send in ${list} (until then every call is dropped). Leave out currency, levels, permissions and server-only functions.` });
        guarded = true;
      }

      // client data in outgoing HTTP requests
      if (!guarded && rules.has("CLIENT_TO_HTTP")) {
        const finding = findings.find((x) => x.param === p && x.rule === "CLIENT_TO_HTTP")!;
        if (f.httpUrlWhole) {
          declare(h, "ALLOWED_URLS", `${wireIndent}local ALLOWED_URLS = {\n${wireIndent}\t-- TODO(RemoteGuard): the exact URLs this remote may request, e.g. ["https://example.com/api/status"] = true\n${wireIndent}}`);
          guards.push(`if typeof(${p}) ~= "string" or not ALLOWED_URLS[${p}] then ${ret} end`);
          applied.push({ rule: "CLIENT_TO_HTTP", param: p, change: `Only URLs listed in ALLOWED_URLS can be requested; anything else is dropped.` });
          manual.push({ rule: "CLIENT_TO_HTTP", severity: "medium", param: p, title: "Fill in ALLOWED_URLS", todo: `List the URLs this remote may fetch in ALLOWED_URLS (until then it fetches nothing). Better: let the client send an id and keep the URLs on the server.` });
          guarded = true;
        } else if (f.httpUrlLine !== undefined) {
          useValidator();
          // `#name > 20` makes a string look numeric, and a number concatenated into a URL looks stringy: trust typeof first
          const declaredType = new RegExp(`typeof\\s*\\(\\s*${escapeRe(p)}\\s*\\)\\s*[~=]=\\s*["'](\\w+)`).exec(h.body)?.[1];
          if (declaredType ? declaredType === "number" : t === "number" && !f.stringy) {
            const max = `MAX_${upper(p)}`;
            declare(h, max, `${wireIndent}local ${max} = 1e9 -- TODO(RemoteGuard): the largest ${p} a player should be able to send`);
            guards.push(`if not RemoteValidator.number(${p}, 0, ${max}, true) then ${ret} end`);
            applied.push({ rule: "CLIENT_TO_HTTP", param: p, change: `\`${p}\` must be a whole number from 0 to ${max} before it goes into the URL.` });
          } else {
            guards.push(`if not RemoteValidator.string(${p}, 64) or not string.match(${p}, "^[%w_%-]+$") then ${ret} end`);
            applied.push({ rule: "CLIENT_TO_HTTP", param: p, change: `\`${p}\` must be 1-64 letters, digits, \`_\` or \`-\` before it goes into the URL (no \`/\`, \`?\`, \`&\` or \`#\`).` });
            manual.push({ rule: "CLIENT_TO_HTTP", severity: "low", param: p, title: `Check the allowed characters for \`${p}\``, todo: `If ${p} may contain other characters, escape it with HttpService:UrlEncode(${p}) instead of the pattern check.` });
          }
          guarded = true;
        } else {
          // only in the body: the risk is spam, so cap the size; rate limiting is handled with NO_RATE_LIMIT
          if (!f.lengthChecked && (t === "string" || f.stringy)) {
            useValidator();
            const len = `MAX_${upper(p)}_LENGTH`;
            declare(h, len, `${wireIndent}local ${len} = 500 -- TODO(RemoteGuard): the longest ${p} you forward`);
            guards.push(`if not RemoteValidator.string(${p}, ${len}) then ${ret} end`);
            applied.push({ rule: "CLIENT_TO_HTTP", param: p, change: `\`${p}\` must be a string of at most ${len} bytes before it is sent.` });
            guarded = true;
          }
          manual.push({ rule: "CLIENT_TO_HTTP", severity: finding.severity, param: p, title: finding.title, todo: `Rate-limit this remote per player (RateLimiter), and prefer sending server-built messages. A Discord webhook called from a game should go through a relay with its own limits; anyone who can fire this remote can post through it.` });
        }
      }

      // client-passed instances
      if (!guarded && rules.has("CLIENT_INSTANCE_TRUST")) {
        const cls = new RegExp(`${escapeRe(p)}\\s*:\\s*IsA\\s*\\(\\s*["'](\\w+)["']`).exec(h.body)?.[1];
        const claims = new RegExp(`${escapeRe(p)}\\s*:\\s*SetAttribute\\s*\\(\\s*["']\\w*Owner`).test(h.body);
        const finding = findings.find((x) => x.param === p && x.rule === "CLIENT_INSTANCE_TRUST")!;
        if (PLAYER_TARGET.test(p) || /:\s*Kick\s*\(/.test(h.body)) {
          manual.push({ rule: "CLIENT_INSTANCE_TRUST", severity: finding.severity, param: p, title: finding.title, todo: `Decide on the server whether the caller may act on this player (e.g. count votes from several players, check admin UserIds). The client's choice alone must not be enough.` });
          continue;
        }
        useValidator();
        if (COMBAT.test(p) || /TakeDamage|Health/.test(h.body)) {
          declare(h, "MAX_REACH", `${wireIndent}local MAX_REACH = 15 -- TODO(RemoteGuard): weapon range in studs`);
          guards.push(`if not RemoteValidator.canTarget(${p}, ${player}, MAX_REACH) then ${ret} end`);
          applied.push({ rule: "CLIENT_INSTANCE_TRUST", param: p, change: `\`${p}\` must be another character within MAX_REACH studs (not the caller).` });
        } else if (claims) {
          guards.push(`if not RemoteValidator.instance(${p}, "${cls ?? "Instance"}") or ${p}:GetAttribute("OwnerUserId") ~= nil then ${ret} end`);
          applied.push({ rule: "CLIENT_INSTANCE_TRUST", param: p, change: `Only unowned objects can be claimed (OwnerUserId must be empty).` });
          manual.push({ rule: "CLIENT_INSTANCE_TRUST", severity: "medium", param: p, title: `Check that \`${p}\` is claimable`, todo: `Also check that \`${p}\` is one of your claimable objects (e.g. \`${p}:IsDescendantOf(workspace.Plots)\`) and that the player doesn't already own one.` });
        } else if (/^(tool|item|weapon|gear)/i.test(p) || cls === "Tool") {
          declare(h, "ALLOWED_TOOL_FOLDER", `${wireIndent}local ALLOWED_TOOL_FOLDER = game:GetService("ReplicatedStorage") -- TODO(RemoteGuard): the folder players may take tools from`);
          guards.push(`if not RemoteValidator.instance(${p}, "${cls ?? "Tool"}") or not ${p}:IsDescendantOf(ALLOWED_TOOL_FOLDER) then ${ret} end`);
          applied.push({ rule: "CLIENT_INSTANCE_TRUST", param: p, change: `\`${p}\` must come from ALLOWED_TOOL_FOLDER.` });
          manual.push({ rule: "CLIENT_INSTANCE_TRUST", severity: "medium", param: p, title: "Set ALLOWED_TOOL_FOLDER", todo: "Point ALLOWED_TOOL_FOLDER at the folder of tools players may take, and check the player has unlocked the tool. Better: let the client send a tool name and clone the server's copy." });
        } else {
          guards.push(`if not RemoteValidator.ownedBy(${p}, ${player}) then ${ret} end`);
          if (cls) guards[guards.length - 1] = `if not RemoteValidator.instance(${p}, "${cls}") or not RemoteValidator.ownedBy(${p}, ${player}) then ${ret} end`;
          applied.push({ rule: "CLIENT_INSTANCE_TRUST", param: p, change: `\`${p}\` must have OwnerUserId == ${player}.UserId (on it or an ancestor).` });
          manual.push({ rule: "CLIENT_INSTANCE_TRUST", severity: "medium", param: p, title: "Set OwnerUserId on owned objects", todo: `RemoteValidator.ownedBy reads the OwnerUserId attribute. Set it on the server when a player places or buys an object, or replace this check with your own ownership data.` });
        }
        guarded = true;
      }

      // target already typed/owned, only the reach check is missing
      if (!guarded && rules.has("MISSING_DISTANCE_CHECK")) {
        useValidator();
        const combat = COMBAT.test(p) || /TakeDamage|Health|BreakJoints/.test(h.body);
        declare(h, "MAX_REACH", `${wireIndent}local MAX_REACH = ${combat ? 15 : 12} -- TODO(RemoteGuard): ${combat ? "weapon range" : "how close a player must be"} in studs`);
        guards.push(combat
          ? `if not RemoteValidator.canTarget(${p}, ${player}, MAX_REACH) then ${ret} end`
          : `if not RemoteValidator.near(${p}, ${player}, MAX_REACH) then ${ret} end`);
        applied.push({ rule: "MISSING_DISTANCE_CHECK", param: p, change: combat ? `\`${p}\` must be another character within MAX_REACH studs (not the caller).` : `\`${p}\` must be within MAX_REACH studs of the player's character.` });
        guarded = true;
      }

      // tables
      if (!guarded && (rules.has("UNBOUNDED_TABLE") || (rules.has("MISSING_TYPE_CHECK") && t === "table") || (rules.has("CLIENT_DATASTORE_WRITE") && f.tabley))) {
        useValidator();
        if (f.tableStoreLine !== undefined || f.dataStoreValueLine !== undefined) {
          const schema = `${upper(p)}_SCHEMA`;
          declare(h, schema, `${wireIndent}local ${schema} = {\n${wireIndent}\t-- TODO(RemoteGuard): every key the client may save and its type, e.g. music = "boolean"\n${wireIndent}}`);
          guards.push(`${p} = RemoteValidator.record(${p}, ${schema})`, `if not ${p} then ${ret} end`);
          applied.push({ rule: "UNBOUNDED_TABLE", param: p, change: `Only keys listed in ${schema}, with the right types, are kept.` });
        } else {
          guards.push(`if not RemoteValidator.array(${p}, 50) then ${ret} end`, `${p} = RemoteValidator.unique(${p})`);
          applied.push({ rule: "UNBOUNDED_TABLE", param: p, change: `\`${p}\` must be a flat array of at most 50 entries; duplicates are removed.` });
        }
        guarded = true;
      }

      // numbers, vectors, CFrames, strings, booleans
      if (!guarded && (rules.has("MISSING_TYPE_CHECK") || rules.has("MISSING_NUMERIC_VALIDATION") || rules.has("UNBOUNDED_STRING"))) {
        useValidator();
        const max = `MAX_${upper(p)}`;
        if (t === "Vector3") {
          if (/dir|look|aim|normal/i.test(p)) {
            guards.push(`if not RemoteValidator.unitVector(${p}) then ${ret} end`);
            applied.push({ rule: "MISSING_NUMERIC_VALIDATION", param: p, change: `\`${p}\` must be a finite unit vector (rejects NaN, infinity and the zero vector).` });
          } else {
            declare(h, max, `${wireIndent}local ${max} = 1000 -- TODO(RemoteGuard): the largest magnitude ${p} may have`);
            guards.push(`if not RemoteValidator.vector3(${p}, ${max}) then ${ret} end`);
            applied.push({ rule: "MISSING_NUMERIC_VALIDATION", param: p, change: `\`${p}\` must be a finite Vector3 with Magnitude <= ${max}.` });
          }
        } else if (/^(cf|cframe)$/i.test(p) || /CFrame/.test(f.annotation ?? "") || (f.vector && /CFrame/.test(h.body) && /cf/i.test(p))) {
          const dist = `MAX_${upper(p)}_DISTANCE`;
          declare(h, dist, `${wireIndent}local ${dist} = 50 -- TODO(RemoteGuard): how far from the character ${p} may be`);
          guards.push(
            `local rgRoot = ${player}.Character and ${player}.Character:FindFirstChild("HumanoidRootPart")`,
            `if not RemoteValidator.cframe(${p}) or not rgRoot or (${p}.Position - rgRoot.Position).Magnitude > ${dist} then ${ret} end`,
          );
          applied.push({ rule: "MISSING_NUMERIC_VALIDATION", param: p, change: `\`${p}\` must be a finite CFrame within ${dist} studs of the character.` });
        } else if (t === "string") {
          const len = `MAX_${upper(p)}_LENGTH`;
          declare(h, len, `${wireIndent}local ${len} = 100 -- TODO(RemoteGuard): the longest ${p} you allow`);
          guards.push(`if not RemoteValidator.string(${p}, ${len}) then ${ret} end`);
          applied.push({ rule: "UNBOUNDED_STRING", param: p, change: `\`${p}\` must be a string of at most ${len} bytes.` });
          if (/\.(Text|Name|Title)\s*=|SetAttribute/.test(h.body)) manual.push({ rule: "UNBOUNDED_STRING", severity: "medium", param: p, title: `Filter \`${p}\``, todo: `Text shown to other players must go through TextService:FilterStringAsync first (Roblox requirement).` });
        } else if (t === "Instance") {
          const cls = new RegExp(`${escapeRe(p)}\\s*:\\s*IsA\\s*\\(\\s*["'](\\w+)["']`).exec(h.body)?.[1] ?? "Instance";
          guards.push(`if not RemoteValidator.instance(${p}, "${cls}") then ${ret} end`);
          applied.push({ rule: "MISSING_TYPE_CHECK", param: p, change: `\`${p}\` must be a ${cls}.` });
        } else if (/^boolean/.test(f.annotation ?? "")) {
          guards.push(`if not RemoteValidator.boolean(${p}) then ${ret} end`);
          applied.push({ rule: "MISSING_TYPE_CHECK", param: p, change: `\`${p}\` must be a boolean.` });
        } else {
          declare(h, max, `${wireIndent}local ${max} = 100 -- TODO(RemoteGuard): the largest ${p} a player should be able to send`);
          const integer = INTEGERISH.test(p) || f.loopBoundLine !== undefined;
          const lo = f.loopBoundLine !== undefined ? 1 : 0;
          guards.push(`if not RemoteValidator.number(${p}, ${lo}, ${max}${integer ? ", true" : ""}) then ${ret} end`);
          applied.push({ rule: rules.has("MISSING_NUMERIC_VALIDATION") ? "MISSING_NUMERIC_VALIDATION" : "MISSING_TYPE_CHECK", param: p, change: `\`${p}\` must be a finite ${integer ? "whole " : ""}number from ${lo} to ${max}.` });
        }
      }
    }

    // findings on a parameter that no branch above patched or explained: hand them back
    for (const f of findings.filter((x) => x.param)) {
      const covered = applied.some((a) => a.param === f.param) || manual.some((m) => m.param === f.param && m.rule === f.rule);
      if (!covered) manual.push({ rule: String(f.rule), severity: f.severity, param: f.param, title: f.title, todo: f.fix ?? f.detail });
    }

    // ---- handler level ----
    for (const f of findings.filter((x) => !x.param)) {
      if (f.rule === "NO_RATE_LIMIT") {
        modules.add("RateLimiter");
        const lim = `${leaf}Limiter`;
        // outside web requests (webhooks, APIs) share a per-server budget: one call every few seconds is plenty
        const [perSecond, burst] = report.mutates.http ? [0.2, 3] : report.mutates.economy || report.mutates.health ? [2, 4] : h.kind === "Function" ? [4, 8] : [10, 20];
        declare(h, lim, `${wireIndent}local ${lim} = RateLimiter.new(${perSecond}, ${burst}) -- TODO(RemoteGuard): calls per second, burst size`);
        guards.unshift(`if not ${lim}:allow(${player}) then ${ret} end`);
        applied.push({ rule: "NO_RATE_LIMIT", change: `Per-player rate limit: ${perSecond < 1 ? `one call every ${Math.round(1 / perSecond)}s` : `${perSecond}/s`} with bursts of ${burst}. Extra calls are dropped (no kick).` });
      } else if (f.rule === "MISSING_AFFORDABILITY_CHECK") {
        const d = findDecrements(h.body).find((x) => f.evidence && x.text === f.evidence);
        const at = d && firstEffect(h.body, d.line - 1);
        if (!d || at === undefined) {
          // in a helper function, or after something was already handed out: a check in the wrong place makes it worse
          manual.push({ rule: String(f.rule), severity: f.severity, title: f.title, todo: `${f.fix ?? f.detail} Put the check before anything is given, not just before the subtraction.` });
          continue;
        }
        const i = at;
        const m = /-=\s*(.+?)\s*$/.exec(d.text) ?? /=\s*[\w.[\]"']+\s*-\s*(.+?)\s*$/.exec(d.text);
        if (!m) continue;
        const lead = indentAt(code, bodyLineStarts[i]);
        edits.push({ at: bodyLineStarts[i], del: 0, text: `${lead}if ${d.stat} < ${m[1]} then ${ret} end -- can't afford it\n` });
        applied.push({ rule: "MISSING_AFFORDABILITY_CHECK", change: `Checks ${d.stat} >= ${m[1]} before subtracting.` });
      } else if (f.rule !== "MISSING_PLAYER_PARAM") {
        manual.push({ rule: String(f.rule), severity: f.severity, title: f.title, todo: f.fix ?? f.detail });
      }
    }

    if (guards.length) edits.push({ at: h.paramsClose + 1, del: 0, text: "\n" + guards.map((g) => ind + g).join("\n") + (oneLiner ? "\n" + ind : "") });
  }

  // declarations above each wire statement
  for (const [at, lines] of decls) edits.push({ at, del: 0, text: lines.join("\n") + "\n\n" });
  // require lines at the top
  const req = [...modules].filter((m) => m !== "SafeDataStore" && !new RegExp(`\\blocal\\s+${m}\\b`).test(code)).map(requireLine);
  if (req.length) edits.push({ at: topInsertPoint(code), del: 0, text: req.join("\n") + "\n" });

  // apply, last first (stable for equal offsets: later-registered first)
  let patched = code;
  edits
    .map((e, i) => ({ ...e, i }))
    .sort((a, b) => b.at - a.at || b.i - a.i)
    .forEach((e) => {
      patched = patched.slice(0, e.at) + e.text + patched.slice(e.at + e.del);
    });

  const after = auditRemote(patched, opts.remote_name ?? "");
  const changed = patched !== code;
  if (changed) notes.push("Review every line marked TODO(RemoteGuard) and tune the constants for your game before publishing.", "This patch was generated, not tested in your game. Playtest the remote after applying it.");
  return {
    changed,
    patched_code: patched,
    diff: unifiedDiff(code, patched, opts.file ?? "handler.luau"),
    applied,
    manual,
    modules_needed: [...modules],
    module_install: modules.size ? MODULE_INSTALL : undefined,
    remaining: {
      summary: after.summary,
      high_or_critical: after.findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.high).map((f) => ({ rule: String(f.rule), param: f.param, title: f.title })),
    },
    notes,
  };
}
