import { createHash } from "node:crypto";
import { impactFor } from "./audit/impact.js";
import type { ModuleName } from "./modules.js";
import type { Finding, Severity } from "./types.js";
import { sortFindings } from "./types.js";

/** The one finding shape every RemoteGuard tool returns. */
export interface StandardFinding {
  /** Stable id: RG-<rule>-<6 hex>. Built from the rule, place and code, not the line number, so edits elsewhere don't change it. */
  id: string;
  severity: Severity;
  category: Category;
  rule: string;
  /** Remote name, or script path for script-level checks. */
  path: string;
  /** File (CLI) or script path, when different from `path`. */
  file?: string;
  line?: number;
  param?: string;
  title: string;
  /** Plain language: what an exploiter (or a bug) could do. */
  exploit_scenario: string;
  /** The RemoteGuard Luau module that fixes this, if one does. */
  suggested_module?: ModuleName;
  fix_instructions: string;
  /** Omitted in compact output. */
  detail?: string;
  evidence?: string;
  source?: "static" | "dynamic";
  attack?: Finding["attack"];
}

export type Category =
  | "input-validation"
  | "trusted-client-value"
  | "authorization"
  | "distance"
  | "rate-limit"
  | "economy"
  | "datastore"
  | "purchases"
  | "code-execution"
  | "backdoor"
  | "exposure"
  | "text-filtering"
  | "movement"
  | "client-trust"
  | "http"
  | "logic";

const CATEGORY: Record<string, Category> = {
  MISSING_TYPE_CHECK: "input-validation",
  MISSING_NUMERIC_VALIDATION: "input-validation",
  UNBOUNDED_STRING: "input-validation",
  UNBOUNDED_TABLE: "input-validation",
  MISSING_PLAYER_PARAM: "logic",
  TRUSTED_CLIENT_VALUE: "trusted-client-value",
  CLIENT_INSTANCE_TRUST: "authorization",
  NO_STATE_CHECK: "logic",
  MISSING_DISTANCE_CHECK: "distance",
  INTERACTION_NO_DISTANCE_CHECK: "distance",
  NO_RATE_LIMIT: "rate-limit",
  MISSING_AFFORDABILITY_CHECK: "economy",
  CLIENT_DATASTORE_WRITE: "datastore",
  DS_NO_PCALL: "datastore",
  DS_SETASYNC_PLAYER_DATA: "datastore",
  DS_NO_BINDTOCLOSE: "datastore",
  DS_NO_SESSION_LOCK: "datastore",
  RECEIPT_NO_PRODUCT_CHECK: "purchases",
  RECEIPT_PLAYER_NOT_VERIFIED: "purchases",
  RECEIPT_GRANTED_BEFORE_SAVE: "purchases",
  RECEIPT_NO_PURCHASE_ID_CHECK: "purchases",
  CODE_EXECUTION: "code-execution",
  EXPOSED_WEBHOOK: "exposure",
  EXPOSED_SECRET: "exposure",
  EXPOSED_ADMIN_LIST: "exposure",
  SERVER_LOGIC_CLIENT_VISIBLE: "exposure",
  TEXT_NOT_FILTERED: "text-filtering",
  CLIENT_SETS_POSITION: "movement",
  CLIENT_TO_HTTP: "http",
  CLIENT_SIDE_GATE: "client-trust",
  CLIENT_SIDE_ANTICHEAT: "client-trust",
  CLIENT_ONLY_CHANGE: "client-trust",
  CLIENT_CHOSEN_MEMBER: "trusted-client-value",
  CHECK_THEN_WAIT: "economy",
  PURCHASE_SIGNAL_TRUSTED: "purchases",
  PASS_TRIAL_SAVED: "purchases",
  INVOKE_CLIENT: "client-trust",
  TELEPORT_DATA_TRUSTED: "client-trust",
  SERVER_WALKSPEED_CHECK: "movement",
  ADMIN_BY_NAME: "authorization",
  SHARED_DEFAULT_TABLE: "datastore",
  TOOL_TOUCH_DAMAGE: "distance",
  DS_LOAD_FAIL_SAVES_DEFAULTS: "datastore",
  DS_UPDATE_IGNORES_OLD: "datastore",
};

const MODULE: Record<string, ModuleName> = {
  MISSING_TYPE_CHECK: "RemoteValidator",
  MISSING_NUMERIC_VALIDATION: "RemoteValidator",
  UNBOUNDED_STRING: "RemoteValidator",
  UNBOUNDED_TABLE: "RemoteValidator",
  TRUSTED_CLIENT_VALUE: "RemoteValidator",
  CLIENT_INSTANCE_TRUST: "RemoteValidator",
  MISSING_DISTANCE_CHECK: "RemoteValidator",
  INTERACTION_NO_DISTANCE_CHECK: "RemoteValidator",
  NO_RATE_LIMIT: "RateLimiter",
  DS_NO_PCALL: "SafeDataStore",
  DS_SETASYNC_PLAYER_DATA: "SafeDataStore",
  DS_NO_BINDTOCLOSE: "SafeDataStore",
  RECEIPT_GRANTED_BEFORE_SAVE: "SafeDataStore",
  TEXT_NOT_FILTERED: "SafeText",
  CLIENT_SETS_POSITION: "RemoteValidator",
  CLIENT_TO_HTTP: "RateLimiter",
  CLIENT_SIDE_ANTICHEAT: "MovementGuard",
  SERVER_WALKSPEED_CHECK: "MovementGuard",
  TOOL_TOUCH_DAMAGE: "RemoteValidator",
  CLIENT_CHOSEN_MEMBER: "RemoteValidator",
  DS_UPDATE_IGNORES_OLD: "SafeDataStore",
};

export function categoryOf(rule: string): Category {
  if (CATEGORY[rule]) return CATEGORY[rule];
  if (rule.startsWith("BACKDOOR_")) return "backdoor";
  if (rule.startsWith("DYNAMIC") || rule.startsWith("PLAYTEST")) return "logic";
  return "logic";
}

function stableId(f: Finding, path: string): string {
  // static: the code itself; playtest: the attack (its evidence holds live values)
  const what = f.source === "dynamic" ? `dynamic|${f.attack?.id ?? ""}` : (f.evidence ?? "").replace(/\s+/g, "");
  const h = createHash("sha1").update(`${f.rule}|${path}|${f.file ?? ""}|${f.param ?? ""}|${what}`).digest("hex").slice(0, 6);
  return `RG-${f.rule}-${h}`;
}

/** The same code twice in one script gets -2, -3, ... in line order. */
function numberRepeats(list: StandardFinding[]): StandardFinding[] {
  const seen = new Map<string, number>();
  for (const f of [...list].sort((a, b) => (a.line ?? 0) - (b.line ?? 0))) {
    const n = (seen.get(f.id) ?? 0) + 1;
    seen.set(f.id, n);
    if (n > 1) f.id += `-${n}`;
  }
  return list;
}

/** Dynamic (playtest) findings carry the static rule they confirm in `attack`/`rule`; keep their rule as-is. */
export function toStandard(f: Finding, opts: { compact?: boolean } = {}): StandardFinding {
  const rule = String(f.rule);
  const path = f.remote ?? f.file ?? "unknown";
  const out: StandardFinding = {
    id: stableId(f, path),
    severity: f.severity,
    category: categoryOf(rule),
    rule,
    path,
    title: f.title,
    exploit_scenario: f.impact ?? impactFor(f),
    fix_instructions: f.fix ?? "",
  };
  if (f.file && f.file !== path) out.file = f.file;
  if (f.line) out.line = f.line;
  if (f.param) out.param = f.param;
  const mod = MODULE[rule];
  if (mod) out.suggested_module = mod;
  if (f.source) out.source = f.source;
  if (!opts.compact) {
    if (f.detail) out.detail = f.detail;
    if (f.evidence) out.evidence = f.evidence;
    if (f.attack) out.attack = f.attack;
  } else if (f.attack && f.source === "dynamic") {
    out.attack = { id: f.attack.id, description: f.attack.description };
  }
  return out;
}

export function standardize(findings: Finding[], opts: { compact?: boolean; min_severity?: Severity; limit?: number } = {}) {
  const rank: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
  // ids are given over the whole list, so filters never change them
  const kept = numberRepeats(sortFindings(findings).map((f) => toStandard(f, opts))).filter((f) => !opts.min_severity || rank[f.severity] >= rank[opts.min_severity]);
  const limited = opts.limit ? kept.slice(0, opts.limit) : kept;
  const summary: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) summary[f.severity]++;
  return {
    summary,
    findings: limited,
    ...(limited.length < kept.length ? { truncated: kept.length - limited.length } : {}),
    ...(kept.length < findings.length ? { hidden_below_min_severity: findings.length - kept.length } : {}),
  };
}

/** Accepts standard or legacy findings (e.g. passed back into write_report) and returns legacy ones. */
export function fromAny(f: Partial<StandardFinding> & Partial<Finding>): Finding {
  return {
    rule: f.rule ?? (f.id ? f.id.replace(/^RG-/, "").replace(/-[0-9a-f]{6}(?:-\d+)?$/, "") : "UNKNOWN"),
    severity: f.severity ?? "info",
    title: f.title ?? "",
    detail: f.detail ?? "",
    remote: f.remote ?? f.path,
    file: f.file,
    param: f.param,
    line: f.line,
    evidence: f.evidence,
    fix: f.fix ?? f.fix_instructions,
    impact: f.impact ?? f.exploit_scenario,
    source: f.source,
    attack: f.attack,
  };
}
