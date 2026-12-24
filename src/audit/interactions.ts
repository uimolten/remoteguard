import { lex, lineOf, matchBlockEnd, matchParen } from "../luau/lex.js";
import type { Finding, Severity } from "../types.js";

const SIGNAL = /([A-Za-z_][\w.]*(?:\s*:\s*(?:WaitForChild|FindFirstChild|FindFirstChildOfClass)\s*\([^)]*\))*(?:\.[A-Za-z_]\w*)*)\s*\.\s*(Triggered|TriggerEnded|MouseClick|RightMouseClick|Touched)\s*:\s*Connect\s*\(\s*function\s*\(/g;
const ACTS = /\.Value\s*[-+*]?=(?!=)|:\s*TakeDamage\s*\(|\.Health\s*[-+]?=(?!=)|:\s*Clone\s*\(|\.Parent\s*=(?!=)|:\s*Destroy\s*\(|:\s*SetAttribute\s*\(|IncrementAsync|UpdateAsync|:\s*PivotTo\s*\(|\.CFrame\s*=(?!=)|:\s*BreakJoints\s*\(/;
const VALUABLE = /\.Value\s*[-+*]?=(?!=)|:\s*TakeDamage\s*\(|\.Health\s*[-+]?=(?!=)|:\s*Clone\s*\(|IncrementAsync|UpdateAsync|leaderstats|[Cc]oins|[Cc]ash|[Gg]ems/;
const DISTANCE = /Magnitude|DistanceFromCharacter|:\s*Distance\b|RemoteValidator\s*\.\s*(?:near|canTarget)|GetPartBoundsInRadius|GetPartsInPart|WorldRoot/;

/**
 * ProximityPrompt.Triggered / ClickDetector.MouseClick / BasePart.Touched handlers that change game state without a
 * server-side distance check.
 */
export function auditInteractions(code: string, path?: string): Finding[] {
  const { clean, masked } = lex(code);
  const out: Finding[] = [];
  for (const m of masked.matchAll(SIGNAL)) {
    const fnIdx = masked.indexOf("function", (m.index ?? 0) + m[0].length - 10);
    const open = masked.indexOf("(", fnIdx);
    const close = matchParen(masked, open);
    const end = matchBlockEnd(masked, fnIdx);
    const body = masked.slice(close + 1, end);
    if (!ACTS.test(body) || DISTANCE.test(body)) continue;
    // effects shown on one player's screen
    if (/\bLocalPlayer\b/.test(body) || /\bLocalPlayer\b|OnClientEvent/.test(masked)) continue;
    const signal = m[2];
    // a hitbox library's own `Touched(hit, humanoid)` signal: Roblox passes one argument
    if (signal === "Touched" && masked.slice(open + 1, close).includes(",")) continue;
    const touch = signal === "Touched";
    // a Touched handler that only hurts or moves whoever touched it (kill bricks, teleport pads) gains an exploiter nothing
    if (touch && !/\.Value\s*[-+*]?=(?!=)|IncrementAsync|UpdateAsync|:\s*Clone\s*\(|leaderstats|[Cc]oins|[Cc]ash|[Gg]ems|SetAttribute/.test(body)) continue;
    const valuable = VALUABLE.test(body);
    const severity: Severity = touch || valuable ? "medium" : "low";
    const kind = touch ? "Touched" : signal.includes("Mouse") ? "ClickDetector" : "ProximityPrompt";
    const line = lineOf(clean, m.index ?? 0);
    out.push({
      rule: "INTERACTION_NO_DISTANCE_CHECK",
      severity,
      title: `${kind} handler acts without a server-side distance check`,
      detail: touch
        ? "Exploit tools can fire Touched for any part from anywhere on the map (and clients control their own character's physics), so a Touched handler that gives rewards or deals damage needs its own distance or position check on the server."
        : `Exploit tools are known to trigger ${kind === "ClickDetector" ? "ClickDetectors" : "ProximityPrompts"} without walking up to them. For anything valuable, re-check on the server that the player's character is close, alive and allowed to use it.`,
      remote: path ?? `${m[1].replace(/\s+/g, "")}.${signal}`,
      file: path,
      line,
      evidence: (clean.split("\n")[line - 1] ?? "").trim(),
      fix: "Before acting, check distance on the server, e.g. `RemoteValidator.near(part, player, MAX_DISTANCE)` (or `(part.Position - root.Position).Magnitude <= MAX_DISTANCE`), plus a per-player cooldown.",
      source: "static",
    });
  }
  return out;
}
