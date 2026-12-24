import type { AttackCase, GeneratedAttacks } from "./attacks/generate.js";
import { clientScript, cleanupScript, collectScript, serverProbeScript } from "./attacks/luau.js";
import { checkRun, type Change, type CheckResult, type RunRecord, type RunSummary } from "./check/check.js";

/**
 * Attacks that worked, saved so the same ones can be fired again after a fix. The point is proof: "was exploitable,
 * now blocked", and that a normal call still does what it did before.
 */
export interface ReplayCase {
  format: "remoteguard-replay/1";
  remotes: { path: string; kind: GeneratedAttacks["remote_kind"] }[];
  settle_seconds: number;
  attacks: (AttackCase & { remote_path: string; remote_kind: GeneratedAttacks["remote_kind"] })[];
  before: { id: string; remote: string; verdict: CheckResult["verdict"]; severity: CheckResult["severity"]; changed: string[]; reasons: string[] }[];
}

const RAN = new Set(["vulnerable", "suspicious"]);
const changedKeys = (c: Change[]) => c.map((x) => x.key);

/** Build a case from a judged run. Keeps the normal call and every attack that got through. */
export function makeReplayCase(run: RunSummary, attacks: (Partial<AttackCase> & { id: string; remote_path?: string; remote_kind?: string })[], settle?: number): ReplayCase | undefined {
  const byId = new Map(attacks.map((a) => [a.id, a]));
  const keep = run.results.filter((r) => RAN.has(r.verdict) || r.category === "baseline");
  if (!keep.some((r) => RAN.has(r.verdict))) return undefined;
  const list: ReplayCase["attacks"] = [];
  for (const r of keep) {
    const a = byId.get(r.attack_id);
    // an attack without its arguments can't be fired again
    if (!a || !Array.isArray(a.args) || !a.remote_path || !a.remote_kind) return undefined;
    list.push(a as ReplayCase["attacks"][number]);
  }
  const remotes = [...new Map(list.map((a) => [a.remote_path, { path: a.remote_path, kind: a.remote_kind }])).values()];
  return {
    format: "remoteguard-replay/1",
    remotes,
    settle_seconds: settle ?? Math.max(0.35, ...list.map((a) => a.settle ?? 0)),
    attacks: list,
    before: keep.map((r) => ({ id: r.attack_id, remote: byId.get(r.attack_id)!.remote_path!, verdict: r.verdict, severity: r.severity, changed: changedKeys(r.changes), reasons: r.reasons })),
  };
}

const LUAU_KINDS = new Set(["RemoteEvent", "RemoteFunction", "UnreliableRemoteEvent"]);

export function parseReplayCase(json: string): ReplayCase {
  const c = JSON.parse(json) as ReplayCase;
  if (c?.format !== "remoteguard-replay/1" || !Array.isArray(c.attacks) || !Array.isArray(c.before) || !Array.isArray(c.remotes)) throw new Error("not a RemoteGuard replay case (use `replay_case` from check_run)");
  for (const a of c.attacks) {
    if (typeof a.id !== "string" || !Array.isArray(a.args) || a.args.some((x) => typeof x !== "string") || !LUAU_KINDS.has(a.remote_kind) || typeof a.remote_path !== "string" || !Number.isInteger(a.count) || a.count < 1 || a.count > 500) {
      throw new Error("the replay case has a broken attack entry");
    }
  }
  return c;
}

/** The Luau to fire a saved case again. Same Studio-only guards as generate_attacks. */
export function replayScripts(c: ReplayCase, watch: string[] = []) {
  return {
    attacks: c.attacks,
    server_probe_luau: serverProbeScript({ remotes: c.remotes, watch }),
    client_attack_luau: clientScript({ attacks: c.attacks, settle: Math.min(5, Math.max(0.05, Number(c.settle_seconds) || 0.35)) }),
    collect_luau: collectScript(),
    cleanup_luau: cleanupScript(),
    steps: [
      "1. Apply the fix first (after the user approved it). Then start a new playtest with start_stop_play, so the game runs the new code.",
      "2. execute_luau Server `server_probe_luau`, then Client `client_attack_luau`, then Server `collect_luau`.",
      "3. Pass the JSON and the same case to prove_fix.",
    ],
  };
}

export interface ProofRow {
  attack: string;
  description: string;
  remote: string;
  before: string;
  after: string;
  result: "blocked" | "still works" | "not tested";
}

export interface Proof {
  verdict: "fixed" | "still_exploitable" | "blocked_but_normal_use_changed" | "incomplete";
  summary: string;
  rows: ProofRow[];
  normal_use: { remote: string; ok: boolean | "unknown"; note: string }[];
  markdown: string;
}

export function proveFix(c: ReplayCase, results: { remote?: string; attacks: (RunRecord & { remote?: string })[] }, ignore: RegExp[] = []): Proof {
  const after = checkRun(results, ignore, Object.fromEntries(c.attacks.map((a) => [a.id, { description: a.description, fire_luau: a.fire_luau }])));
  const find = (id: string, remote: string) => after.results.find((r) => r.attack_id === id && ((r as { remote?: string }).remote ?? remote) === remote);
  const normal_use: Proof["normal_use"] = [];
  const rows: ProofRow[] = [];
  const blockedBaseline = new Set<string>();

  for (const b of c.before) {
    const a = c.attacks.find((x) => x.id === b.id && x.remote_path === b.remote);
    if (a?.category !== "baseline") continue;
    const now = find(b.id, b.remote);
    if (!now) normal_use.push({ remote: b.remote, ok: "unknown", note: "The normal call was not part of this run." });
    else if (!b.changed.length) normal_use.push({ remote: b.remote, ok: "unknown", note: "The normal call changed nothing RemoteGuard could see before the fix either, so this can't show whether it still works. Try it by hand." });
    else {
      const lost = b.changed.filter((k) => !now.changes.some((x) => x.key === k));
      if (lost.length) {
        blockedBaseline.add(b.remote);
        normal_use.push({ remote: b.remote, ok: false, note: `A normal call used to change ${lost.join(", ")} and no longer does. The fix may be too strict, or the arguments it accepts have changed.` });
      } else normal_use.push({ remote: b.remote, ok: true, note: "A normal call still works." });
    }
  }

  for (const b of c.before) {
    if (!RAN.has(b.verdict)) continue;
    const a = c.attacks.find((x) => x.id === b.id && x.remote_path === b.remote);
    // the normal call itself was harmful (it wrote NaN or a negative balance)
    const now = find(b.id, b.remote);
    const row: ProofRow = { attack: b.id, description: a?.description ?? b.id, remote: b.remote, before: `${b.verdict} (${b.severity})`, after: now ? (RAN.has(now.verdict) ? `${now.verdict} (${now.severity})` : now.verdict) : "missing", result: "not tested" };
    if (!now) row.result = "not tested";
    else if (RAN.has(now.verdict)) row.result = "still works";
    else if (now.verdict === "ok" || now.verdict === "baseline") row.result = "blocked";
    // a burst can only be measured against a working normal call
    else if (a?.category === "spam_burst" && now.changes.length === 0 && blockedBaseline.has(b.remote)) row.result = "blocked";
    rows.push(row);
  }

  const n = (r: ProofRow["result"]) => rows.filter((x) => x.result === r).length;
  const verdict: Proof["verdict"] = n("still works")
    ? "still_exploitable"
    : n("not tested") || !rows.length
      ? "incomplete"
      : normal_use.some((u) => u.ok === false)
        ? "blocked_but_normal_use_changed"
        : "fixed";
  const summary = {
    fixed: `Fixed: all ${rows.length} attacks that worked before are blocked${normal_use.some((u) => u.ok === "unknown") ? ". Check by hand that normal play still works" : normal_use.length ? ", and a normal call still works" : ""}.`,
    still_exploitable: `Not fixed yet: ${n("still works")} of ${rows.length} attacks still work.`,
    blocked_but_normal_use_changed: `All ${rows.length} attacks are blocked, but a normal call no longer does what it did. Check that the fix isn't too strict.`,
    incomplete: `Incomplete: ${n("not tested")} of ${rows.length} attacks were not measured in this run. Run the replay again.`,
  }[verdict];
  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  const markdown = [
    `**${summary}**`, "",
    "| Attack | Before the fix | After the fix |", "|---|---|---|",
    ...rows.map((r) => `| ${cell(r.description)} | ${r.before} | ${r.result === "blocked" ? "blocked" : r.result === "still works" ? `**still works**: ${r.after}` : "not measured"} |`),
    "", ...normal_use.map((u) => `- \`${u.remote}\`: ${u.note}`),
  ].join("\n").trimEnd();
  return { verdict, summary, rows, normal_use, markdown };
}
