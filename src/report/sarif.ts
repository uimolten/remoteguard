import type { StandardFinding } from "../format.js";
import type { Severity } from "../types.js";

const LEVEL: Record<Severity, "error" | "warning" | "note"> = { critical: "error", high: "error", medium: "warning", low: "note", info: "note" };
const SCORE: Record<Severity, string> = { critical: "9.5", high: "8.0", medium: "5.0", low: "3.0", info: "0.0" };

/** SARIF 2.1.0, for GitHub code scanning. `fileOf` turns a script path back into a repository file. */
export function toSarif(findings: StandardFinding[], version: string, fileOf: (f: StandardFinding) => string | undefined): string {
  const rules = new Map<string, StandardFinding>();
  for (const f of findings) if (!rules.has(f.rule)) rules.set(f.rule, f);
  const ids = [...rules.keys()].sort();
  return JSON.stringify(
    {
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [
        {
          tool: {
            driver: {
              name: "RemoteGuard",
              version,
              informationUri: "https://github.com/uimolten/remoteguard",
              rules: ids.map((id) => {
                const all = findings.filter((f) => f.rule === id);
                return {
                  id,
                  shortDescription: { text: id.toLowerCase().replace(/_/g, " ") },
                  properties: { tags: ["security", rules.get(id)!.category], "security-severity": SCORE[all[0].severity] },
                };
              }),
            },
          },
          results: findings.map((f) => {
            const uri = fileOf(f);
            return {
              ruleId: f.rule,
              ruleIndex: ids.indexOf(f.rule),
              level: LEVEL[f.severity],
              message: { text: [f.title + ".", f.exploit_scenario, f.fix_instructions && `Fix: ${f.fix_instructions}`].filter(Boolean).join(" ") },
              ...(uri ? { locations: [{ physicalLocation: { artifactLocation: { uri: uri.split("/").map(encodeURIComponent).join("/") }, region: { startLine: f.line ?? 1 } } }] } : {}),
              partialFingerprints: { "remoteguardId/v1": f.id },
            };
          }),
        },
      ],
    },
    null,
    2,
  );
}
