import type { Finding, Severity } from "../types.js";
import { SEVERITY_RANK } from "../types.js";

export type StateValue = string | number | boolean | null;
export type State = Record<string, StateValue>;

export interface AttackInfo {
  id: string;
  category?: string;
  expect?: "baseline" | "no_change" | "bounded";
  description?: string;
  targets?: string;
  sent?: number;
  received?: number;
  client_errors?: string[];
  returns?: string[];
}

export interface Change {
  key: string;
  before: StateValue | undefined;
  after: StateValue | undefined;
  delta?: number;
}

export interface CheckResult {
  attack_id: string;
  verdict: "vulnerable" | "suspicious" | "ok" | "baseline" | "inconclusive";
  severity: Severity | "none";
  reasons: string[];
  changes: Change[];
}

const ABSENT = "<absent>";
const NON_FINITE = new Set(["NaN", "Infinity", "-Infinity", "Vector3(NaN)", "CFrame(NaN)"]);
/** Keys that change on their own during a playtest and should not count as attack effects. */
const NOISE = [/^core\.Workspace#children$/];

function asNum(v: StateValue | undefined): number | undefined {
  return typeof v === "number" ? v : undefined;
}

export function diffState(before: State, after: State, ignore: RegExp[] = []): Change[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const out: Change[] = [];
  for (const key of keys) {
    if ([...NOISE, ...ignore].some((re) => re.test(key))) continue;
    // the probe sends only changed keys and marks missing ones as "<absent>"
    const b = before?.[key] === ABSENT ? undefined : before?.[key];
    const a = after?.[key] === ABSENT ? undefined : after?.[key];
    if (b === a) continue;
    const c: Change = { key, before: b, after: a };
    const nb = asNum(b);
    const na = asNum(a);
    if (nb !== undefined && na !== undefined) c.delta = na - nb;
    out.push(c);
  }
  return out.sort((x, y) => x.key.localeCompare(y.key));
}

const isCurrency = (k: string) =>
  /leaderstats|coin|cash|money|gold|gem|point|xp|balance|credit|level|bank|material|wood|stone|ore|iron|metal|plank|resource|crystal|token|diamond|buck/i.test(k);
const isVictim = (k: string) => k.startsWith("victim");
const isCore = (k: string) => k.startsWith("core.");

function maxSev(a: Severity | "none", b: Severity): Severity {
  return a === "none" || SEVERITY_RANK[b] > SEVERITY_RANK[a] ? b : a;
}

/**
 * Decide whether one attack changed state it should not have.
 * `baselineChanges` is the diff produced by a single legitimate call, used to
 * judge spam bursts (did 40 calls do 40x the work?).
 */
export function checkResult(
  before: State,
  after: State,
  attack: AttackInfo,
  baselineChanges: Change[] = [],
  ignore: RegExp[] = [],
): CheckResult {
  const changes = diffState(before, after, ignore);
  const reasons: string[] = [];
  let severity: Severity | "none" = "none";
  const expect = attack.expect ?? (attack.category === "baseline" ? "baseline" : attack.category === "spam_burst" ? "bounded" : "no_change");

  // NaN / inf written into state is always bad, even from a "valid" call
  const poisoned = changes.filter((c) => typeof c.after === "string" && NON_FINITE.has(c.after) && !(typeof c.before === "string" && NON_FINITE.has(c.before)));
  if (poisoned.length) {
    severity = maxSev(severity, "critical");
    reasons.push(`State poisoned with non-finite values: ${poisoned.map((c) => `${c.key} = ${c.after}`).join(", ")}`);
  }
  const negatives = changes.filter((c) => isCurrency(c.key) && typeof c.after === "number" && c.after < 0 && !(typeof c.before === "number" && c.before < 0));
  if (negatives.length) {
    severity = maxSev(severity, "high");
    reasons.push(`Currency went negative: ${negatives.map((c) => `${c.key} ${c.before} -> ${c.after}`).join(", ")}`);
  }

  if (expect === "baseline") {
    if (!reasons.length) {
      return { attack_id: attack.id, verdict: "baseline", severity: "none", reasons: [`Legitimate call changed ${changes.length} value(s)`], changes };
    }
    return { attack_id: attack.id, verdict: "vulnerable", severity, reasons, changes };
  }

  if (expect === "no_change") {
    const victim = changes.filter((c) => isVictim(c.key));
    if (victim.length) {
      severity = maxSev(severity, "critical");
      reasons.push(`Changed another player's objects: ${victim.map((c) => `${c.key} ${fmt(c.before)} -> ${fmt(c.after)}`).join(", ")}`);
    }
    const core = changes.filter((c) => isCore(c.key));
    if (core.length) {
      severity = maxSev(severity, "critical");
      reasons.push(`Changed core game containers: ${core.map((c) => `${c.key} ${fmt(c.before)} -> ${fmt(c.after)}`).join(", ")}`);
    }
    const gained = changes.filter((c) => !isVictim(c.key) && isCurrency(c.key) && (c.delta ?? 0) > 0);
    if (gained.length) {
      severity = maxSev(severity, "critical");
      reasons.push(`Invalid input increased player currency/stats: ${gained.map((c) => `${c.key} +${c.delta}`).join(", ")}`);
    }
    const accounted = new Set([...poisoned, ...negatives, ...victim, ...core, ...gained].map((c) => c.key));
    const other = changes.filter((c) => !accounted.has(c.key));
    if (other.length) {
      severity = maxSev(severity, "medium");
      reasons.push(`Invalid input was accepted and changed state: ${other.map((c) => `${c.key} ${fmt(c.before)} -> ${fmt(c.after)}`).join(", ")}`);
    }
  }

  if (expect === "bounded") {
    const sent = attack.sent ?? 0;
    const numericBaseline = baselineChanges.filter((c) => typeof c.delta === "number" && c.delta !== 0);
    let maxRatio = 0;
    const scaled: string[] = [];
    for (const b of numericBaseline) {
      const now = changes.find((c) => c.key === b.key);
      if (!now || now.delta === undefined) continue;
      const ratio = now.delta / (b.delta as number);
      if (ratio > maxRatio) maxRatio = ratio;
      scaled.push(`${b.key}: one call ${signed(b.delta as number)}, burst ${signed(now.delta)} (~${ratio.toFixed(1)} calls took effect)`);
    }
    const allowed = Math.max(3, Math.ceil(sent * 0.15));
    if (numericBaseline.length === 0) {
      if (changes.length && !reasons.length) reasons.push("Burst changed state, but the baseline call changed nothing numeric to compare with.");
      return {
        attack_id: attack.id,
        verdict: reasons.length && severity !== "none" ? "vulnerable" : "inconclusive",
        severity,
        reasons: reasons.length ? reasons : ["Baseline call changed no numeric state, so the burst cannot be measured. Pass baseline_args that do something."],
        changes,
      };
    }
    if (maxRatio > allowed) {
      severity = maxSev(severity, "high");
      reasons.push(`No effective rate limit: ${sent} calls sent, ~${Math.round(maxRatio)} took effect (allowed ${allowed}). ${scaled.join("; ")}`);
    }
  }

  let verdict: CheckResult["verdict"];
  if (severity === "none") {
    verdict = "ok";
    if (attack.received === 0 && (attack.sent ?? 0) > 0 && expect !== "bounded") {
      verdict = "inconclusive";
      reasons.push("The call never reached the server listener (Roblox may have dropped an unsupported or oversized argument).");
    } else reasons.push(expect === "bounded" ? "Burst was limited" : "No state changed");
  } else verdict = SEVERITY_RANK[severity] >= SEVERITY_RANK.high ? "vulnerable" : "suspicious";
  return { attack_id: attack.id, verdict, severity, reasons, changes };
}

function fmt(v: StateValue | undefined): string {
  return v === undefined ? "(absent)" : JSON.stringify(v);
}
function signed(n: number): string {
  return n >= 0 ? `+${n}` : String(n);
}

export interface RunRecord extends AttackInfo {
  before: State;
  after: State;
  samples?: unknown[];
}

export interface RunSummary {
  remote: string;
  total: number;
  vulnerable: number;
  suspicious: number;
  ok: number;
  inconclusive: number;
  results: (CheckResult & { category?: string; description?: string; targets?: string })[];
  findings: Finding[];
}

/** Check every record from the probe's collected JSON. */
export interface AttackDetails {
  description?: string;
  fire_luau?: string;
}

/**
 * Check every record from the probe's collected JSON. Records may cover several
 * remotes; each remote's spam burst is judged against that remote's baseline.
 * `details` (from generate_attacks) adds descriptions and the exact attack Luau.
 */
export function checkRun(
  run: { remote?: string; attacks: (RunRecord & { remote?: string })[] },
  ignore: RegExp[] = [],
  details: Record<string, AttackDetails | string> = {},
): RunSummary {
  const attacks = Array.isArray(run.attacks) ? run.attacks : [];
  const detail = (id: string): AttackDetails => {
    const d = details[id];
    return typeof d === "string" ? { fire_luau: d } : d ?? {};
  };
  const baselines = new Map<string, Change[]>();
  for (const a of attacks) {
    if (a.category === "baseline" && !baselines.has(a.remote ?? "")) {
      baselines.set(a.remote ?? "", diffState(norm(a.before), norm(a.after), ignore));
    }
  }
  const results = attacks.map((a) => ({
    ...checkResult(norm(a.before), norm(a.after), a, baselines.get(a.remote ?? "") ?? [], ignore),
    category: a.category,
    description: a.description ?? detail(a.id).description,
    targets: a.targets,
    remote: a.remote,
  }));
  const attackLuau = Object.fromEntries(attacks.map((a) => [a.id, detail(a.id).fire_luau]));
  const remote = run.remote ?? "remote";
  const findings: Finding[] = results
    .filter((r) => r.verdict === "vulnerable" || r.verdict === "suspicious")
    .map((r) => ({
      rule: r.targets && r.targets !== "-" ? r.targets : "DYNAMIC",
      severity: r.severity as Severity,
      title: `Playtest confirmed: ${r.description ?? r.attack_id}`,
      detail: r.reasons.join(" "),
      remote: r.remote ?? remote,
      source: "dynamic" as const,
      evidence: r.changes.slice(0, 8).map((c) => `${c.key}: ${fmt(c.before)} -> ${fmt(c.after)}`).join("\n"),
      attack: { id: r.attack_id, description: r.description ?? r.attack_id, client_luau: attackLuau[r.attack_id] },
    }));
  return {
    remote,
    total: results.length,
    vulnerable: results.filter((r) => r.verdict === "vulnerable").length,
    suspicious: results.filter((r) => r.verdict === "suspicious").length,
    ok: results.filter((r) => r.verdict === "ok" || r.verdict === "baseline").length,
    inconclusive: results.filter((r) => r.verdict === "inconclusive").length,
    results,
    findings,
  };
}

/** Roblox JSONEncode turns empty tables into [] — normalise to {}. */
function norm(s: unknown): State {
  if (!s || Array.isArray(s) || typeof s !== "object") return {};
  return s as State;
}
