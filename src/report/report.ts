import { type Finding, type Severity, SEVERITIES, sortFindings } from "../types.js";

export interface ReportOptions {
  title?: string;
  place?: string;
  notes?: string;
}

const BADGE: Record<Severity, string> = {
  critical: "🟥 CRITICAL",
  high: "🟧 HIGH",
  medium: "🟨 MEDIUM",
  low: "🟦 LOW",
  info: "⬜ INFO",
};

function esc(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** Collapse identical (remote, rule, param, severity) findings and keep the first attack example. */
function dedupe(findings: Finding[]): (Finding & { occurrences: number })[] {
  const map = new Map<string, Finding & { occurrences: number }>();
  for (const f of findings) {
    const key = [f.remote, f.rule, f.param, f.severity, f.source, f.source === "dynamic" ? f.attack?.id : ""].join("|");
    const cur = map.get(key);
    if (cur) cur.occurrences++;
    else map.set(key, { ...f, occurrences: 1 });
  }
  return [...map.values()];
}

export function writeReport(findings: Finding[], opts: ReportOptions = {}): string {
  const list = sortFindings(dedupe(findings));
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, list.filter((f) => f.severity === s).length])) as Record<Severity, number>;
  const remotes = [...new Set(list.map((f) => f.remote ?? "unknown"))];
  const out: string[] = [];
  out.push(`# ${opts.title ?? "Roblox remote security report"}`, "");
  if (opts.place) out.push(`**Place:** ${opts.place}  `);
  out.push(`**Remotes:** ${remotes.length ? remotes.map((r) => `\`${r}\``).join(", ") : "none"}  `);
  const sources = new Set(list.map((f) => f.source ?? "static"));
  out.push(`**Generated:** ${new Date().toISOString().slice(0, 10)} by RemoteGuard (${sources.has("dynamic") ? "static analysis + Studio playtest attacks" : "static analysis"})`, "");
  if (opts.notes) out.push(opts.notes, "");

  out.push("## Summary", "", "| Severity | Count |", "|---|---|");
  for (const s of SEVERITIES) if (counts[s]) out.push(`| ${BADGE[s]} | ${counts[s]} |`);
  if (!list.length) out.push("| ✅ none | 0 |");
  out.push("");

  if (list.length) {
    out.push("| # | Severity | Remote | Issue | Source |", "|---|---|---|---|---|");
    list.forEach((f, i) =>
      out.push(`| ${i + 1} | ${f.severity} | \`${esc(f.remote ?? "-")}\` | ${esc(f.title)} | ${f.source === "dynamic" ? "playtest" : "static"} |`),
    );
    out.push("");
  } else {
    out.push("No issues found. Static checks passed and no attack changed state it shouldn't have.", "");
  }

  list.forEach((f, i) => {
    out.push(`## ${i + 1}. ${BADGE[f.severity]}: ${f.title}`, "");
    const meta = [`**Rule:** \`${f.rule}\``, `**${/^[A-Z][\w]*\.|\//.test(f.remote ?? "") ? "Script" : "Remote"}:** \`${f.remote ?? "-"}\``];
    if (f.file && f.file !== f.remote) meta.push(`**File:** \`${f.file}\``);
    if (f.param) meta.push(`**Argument:** \`${f.param}\``);
    if (f.line) meta.push(`**Line:** ${f.line}`);
    meta.push(`**Found by:** ${f.source === "dynamic" ? "playtest attack" : "static analysis"}`);
    if (f.occurrences > 1) meta.push(`**Occurrences:** ${f.occurrences}`);
    out.push(meta.join(" · "), "");
    if (f.impact) out.push(`**What could happen:** ${f.impact}`, "");
    if (f.detail) out.push(f.detail, "");
    if (f.evidence) out.push("**Evidence**", "", "```" + (f.source === "dynamic" ? "" : "lua"), f.evidence, "```", "");
    if (f.attack) {
      out.push(f.attack.untested
        ? `**Attack to confirm it in a Studio playtest** (not run yet) \`${f.attack.id}\`: ${f.attack.description}`
        : `**Attack** \`${f.attack.id}\`: ${f.attack.description}`, "");
      if (f.attack.client_luau) out.push("```lua", f.attack.client_luau, "```", "");
    }
    if (f.fix) out.push(`**Suggested fix:** ${f.fix}`, "");
  });

  out.push("---", "", "_Only audit games you own, in Studio playtests. RemoteGuard never connects to live servers._", "");
  return out.join("\n");
}
