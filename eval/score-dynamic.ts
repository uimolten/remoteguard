/**
 * Scores the dynamic (playtest) eval run.
 *
 * Input:
 *   eval/place/attacks.json  - written by build-place.ts (every attack, its fixture and metadata)
 *   eval/place/results.json  - the compact output of 04_collect.server.luau:
 *                              { quiet: "id|sent|received ...", changed: [[id, sent, received, before, after], ...] }
 * Output:
 *   eval/DYNAMIC_RESULTS.md
 *
 * A vulnerable fixture counts as detected when at least one of its attacks is judged
 * vulnerable or suspicious by checkRun. A safe fixture counts as a false positive when any of its
 * attacks gets a verdict of medium severity or worse.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkRun, type RunRecord, type State } from "../src/check/check.js";
import { SEVERITY_RANK, type Severity } from "../src/types.js";
import { DYNAMIC_SKIP } from "./build-place.js";

const here = dirname(fileURLToPath(import.meta.url));

/** Why a planted bug can be missed by the playtest even though the static audit finds it. Written after the run. */
const MISS_NOTES: Record<string, string> = {
  "vulnerable/v09_equip_any_tool.luau": "Not observable: the bug clones any Tool the client points at, but the eval place has no replicated Tool to point at (the decoy has none).",
  "vulnerable/v13_admin_loadstring.luau": "Not observable: loadstring is disabled (ServerScriptService.LoadStringEnabled = false), so the payload never runs.",
  "vulnerable/v16_forgot_player_param.luau": "Not observable: the handler only prints, so the wrong parameter order changes no state.",
  "holdout-vulnerable/h03_spawn_count_loop.luau": "Not observable by design: the Minion template is left out of the eval place so a 1e15 loop count cannot freeze the playtest.",
  "holdout-vulnerable/h04_craft_no_cost_check.luau": "Checker gap: one legitimate call already drives Materials.Wood to -2, but materials are not on the checker's currency list, so the negative count is not flagged.",
  "holdout-vulnerable/h05_save_settings_table.luau": "Not observable: the table goes into a DataStore, which the probe does not snapshot.",
};

interface PlannedAttack {
  id: string;
  category: string;
  description: string;
  param_index: number;
  expect: "baseline" | "no_change" | "bounded";
  targets: string;
  fire_luau: string;
  fixture: string;
  group: string;
  set: "tuning" | "holdout";
  remote_path: string;
}
type ChangedRow = [string, number, number, State, State];
interface CompactResults {
  quiet: string;
  changed: ChangedRow[];
}

export interface FixtureScore {
  fixture: string;
  group: string;
  set: string;
  vulnerable: boolean;
  attacks: number;
  flagged: number;
  worst: Severity | "none";
  topEvidence: string;
}

export function scoreDynamic(planned: PlannedAttack[], compact: CompactResults) {
  const observed = new Map<string, { sent: number; received: number; before: State; after: State }>();
  for (const tok of compact.quiet.split(/\s+/).filter(Boolean)) {
    const [id, sent, received] = tok.split("|");
    observed.set(id, { sent: Number(sent), received: Number(received), before: {}, after: {} });
  }
  for (const [id, sent, received, before, after] of compact.changed) observed.set(id, { sent, received, before, after });

  const byFixture = new Map<string, PlannedAttack[]>();
  for (const a of planned) {
    if (!byFixture.has(a.fixture)) byFixture.set(a.fixture, []);
    byFixture.get(a.fixture)!.push(a);
  }

  const missing: string[] = [];
  const scores: FixtureScore[] = [];
  const allFindings = [];
  for (const [fixture, attacks] of byFixture) {
    const records: (RunRecord & { remote: string })[] = [];
    for (const a of attacks) {
      const o = observed.get(a.id);
      if (!o) {
        missing.push(a.id);
        continue;
      }
      records.push({
        id: a.id,
        category: a.category,
        expect: a.expect,
        description: a.description,
        targets: a.targets,
        sent: o.sent,
        received: o.received,
        before: o.before,
        after: o.after,
        remote: a.remote_path,
      });
    }
    const details = Object.fromEntries(attacks.map((a) => [a.id, { description: a.description, fire_luau: a.fire_luau }]));
    const run = checkRun({ remote: attacks[0].remote_path, attacks: records }, [], details);
    const flagged = run.results.filter((r) => r.verdict === "vulnerable" || r.verdict === "suspicious");
    let worst: Severity | "none" = "none";
    for (const r of flagged) {
      const s = r.severity as Severity;
      if (worst === "none" || SEVERITY_RANK[s] > SEVERITY_RANK[worst]) worst = s;
    }
    const top = flagged.sort((x, y) => SEVERITY_RANK[y.severity as Severity] - SEVERITY_RANK[x.severity as Severity])[0];
    scores.push({
      fixture,
      group: attacks[0].group,
      set: attacks[0].set,
      vulnerable: attacks[0].group.includes("vulnerable"),
      attacks: records.length,
      flagged: flagged.length,
      worst,
      topEvidence: top ? `${top.attack_id.split(".")[1]}: ${top.reasons[0]}` : "",
    });
    allFindings.push(...run.findings);
  }

  const vuln = scores.filter((s) => s.vulnerable);
  const safe = scores.filter((s) => !s.vulnerable);
  const isFp = (s: FixtureScore) => s.worst !== "none" && SEVERITY_RANK[s.worst] >= SEVERITY_RANK.medium;
  const metrics = (set?: string) => {
    const v = vuln.filter((s) => !set || s.set === set);
    const f = safe.filter((s) => !set || s.set === set);
    return {
      detected: v.filter((s) => s.flagged > 0).length,
      vulnerable: v.length,
      falsePositives: f.filter(isFp).length,
      safe: f.length,
    };
  };
  return { scores, missing, findings: allFindings, tuning: metrics("tuning"), holdout: metrics("holdout"), all: metrics() };
}

function pct(a: number, b: number) {
  return b ? `${Math.round((a / b) * 100)}%` : "n/a";
}

function main() {
  const planned = JSON.parse(readFileSync(join(here, "place", "attacks.json"), "utf8")) as PlannedAttack[];
  const compact = JSON.parse(readFileSync(join(here, "place", "results.json"), "utf8")) as CompactResults;
  const r = scoreDynamic(planned, compact);
  const row = (name: string, m: ReturnType<typeof scoreDynamic>["all"]) =>
    `| ${name} | ${m.detected}/${m.vulnerable} (${pct(m.detected, m.vulnerable)}) | ${m.falsePositives}/${m.safe} (${pct(m.falsePositives, m.safe)}) |`;
  const skipped = Object.entries(DYNAMIC_SKIP).map(([f, why]) => `- \`${f}\`: ${why}`);
  const lines = [
    "# Dynamic eval results (Studio playtest)",
    "",
    `Generated by \`npm run eval:dynamic\` from \`eval/place/results.json\`: ${planned.length} attacks against ${r.scores.length} planted remotes, run in one Studio playtest through the Roblox Studio MCP.`,
    "",
    "A vulnerable remote counts as **detected** when at least one generated attack was judged `vulnerable` or `suspicious` by `check_run` (state changed in a way the attack should not have caused).",
    "A safe remote counts as a **false positive** when any attack against it was judged medium severity or worse.",
    "",
    "| Set | Detected | False positives |",
    "|---|---|---|",
    row("Tuning", r.tuning),
    row("Held-out", r.holdout),
    row("All", r.all),
    "",
    "The run was recorded before the project was renamed from rbx-remote-audit to RemoteGuard, so the raw `results.json` (and `dynamic-findings.json`, derived from it) still show the old decoy name `__AuditVictim` (now `__RemoteGuardVictim`). Attacks, ids and scoring are unchanged.",
    "",
    "**v0.2.0 re-score.** These numbers come from the same v0.1.0 recording, re-judged by the v0.2.0 checker. The only checker change is that material counts (wood, stone, ore and similar) now count as currency. That fixes the v0.1.0 miss on `h04` (15/21 -> 16/21). The fix was made after seeing that miss, so `h04` is no longer an untouched held-out result. Fixtures added in v0.2.0 have not been run in a playtest yet.",
    "",
    r.missing.length ? `Missing records: ${r.missing.length} (${r.missing.slice(0, 10).join(", ")})` : "Every planned attack was recorded by the server probe.",
    "",
    "## Per remote",
    "",
    "| Fixture | Set | Expected | Attacks | Flagged | Worst | Strongest evidence |",
    "|---|---|---|---|---|---|---|",
    ...r.scores.map(
      (s) =>
        `| \`${s.fixture.split("/")[1]}\` | ${s.set} | ${s.vulnerable ? "vulnerable" : "safe"} | ${s.attacks} | ${s.flagged} | ${s.worst} | ${s.topEvidence.replace(/\|/g, "\\|").slice(0, 160)} |`,
    ),
    "",
    "## Misses",
    "",
    ...r.scores.filter((s) => s.vulnerable && s.flagged === 0).map((s) => `- \`${s.fixture.split("/")[1]}\`: ${MISS_NOTES[s.fixture] ?? "not analysed"}`),
    "",
    "The static audit (`eval/RESULTS.md`) finds every one of these. Static and dynamic checks are meant to be used together: the playtest confirms what it can observe and attaches a working attack; the static audit covers bugs whose effects a solo playtest cannot see.",
    "",
    "## Not run dynamically",
    "",
    ...(skipped.length ? skipped : ["- none"]),
    "",
  ];
  writeFileSync(join(here, "DYNAMIC_RESULTS.md"), lines.join("\n"));
  writeFileSync(join(here, "place", "dynamic-findings.json"), JSON.stringify(r.findings, null, 1));
  console.log({ tuning: r.tuning, holdout: r.holdout, all: r.all, missing: r.missing.length });
  for (const s of r.scores) if (s.vulnerable ? s.flagged === 0 : s.worst !== "none") console.log("CHECK", s.fixture, s.flagged, s.worst, s.topEvidence);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
