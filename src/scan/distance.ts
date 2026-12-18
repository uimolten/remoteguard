import { auditSource } from "../audit/audit.js";
import { auditInteractions } from "../audit/interactions.js";
import { finish, type ScanResult, type ScriptInput } from "./scripts.js";

/** Remote handlers and ProximityPrompt/ClickDetector/Touched handlers that act on far-away targets. */
export function scanDistance(scripts: ScriptInput[]): ScanResult {
  const findings = scripts.flatMap((s) => [
    ...auditSource(s.source ?? "", s.path).findings.filter((f) => f.rule === "MISSING_DISTANCE_CHECK"),
    ...auditInteractions(s.source ?? "", s.path),
  ]);
  return finish(findings, scripts.length);
}
