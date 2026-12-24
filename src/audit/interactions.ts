import { lineOf } from "../luau/lex.js";
import { bodyOf, makeUnit, type Param, readFunction, Resolver } from "../luau/resolve.js";
import type { Finding, Severity } from "../types.js";

const SIGNAL = /([A-Za-z_][\w.]*(?:\s*:\s*(?:WaitForChild|FindFirstChild|FindFirstChildOfClass)\s*\([^)]*\))*(?:\.[A-Za-z_]\w*)*)\s*\.\s*(Triggered|TriggerEnded|PromptButtonHoldBegan|PromptButtonHoldEnded|MouseClick|RightMouseClick|MouseHoverEnter|MouseHoverLeave|DragStart|DragContinue|DragEnd|Touched)\s*:\s*(?:Connect|Once)\s*\(\s*/g;
const ACTS = /\.Value\s*[-+*]?=(?!=)|:\s*TakeDamage\s*\(|\.Health\s*[-+]?=(?!=)|:\s*Clone\s*\(|\.Parent\s*=(?!=)|:\s*Destroy\s*\(|:\s*SetAttribute\s*\(|IncrementAsync|UpdateAsync|:\s*PivotTo\s*\(|\.CFrame\s*=(?!=)|:\s*BreakJoints\s*\(/;
const VALUABLE = /\.Value\s*[-+*]?=(?!=)|:\s*TakeDamage\s*\(|\.Health\s*[-+]?=(?!=)|:\s*Clone\s*\(|IncrementAsync|UpdateAsync|leaderstats|[Cc]oins|[Cc]ash|[Gg]ems/;
const DISTANCE = /Magnitude|DistanceFromCharacter|:\s*Distance\b|RemoteValidator\s*\.\s*(?:near|canTarget)|GetPartBoundsInRadius|GetPartsInPart|WorldRoot/;

/**
 * ProximityPrompt.Triggered / ClickDetector.MouseClick / BasePart.Touched handlers that change game state without a
 * server-side distance check.
 */
export function auditInteractions(code: string, path?: string): Finding[] {
  const unit = makeUnit(code);
  const { clean, masked } = unit;
  const resolver = new Resolver(unit);
  const out: Finding[] = [];
  // a script that belongs to a Tool: it listens for Activated/Equipped or uses the tool's Handle
  const inTool = /\.\s*(?:Activated|Equipped|Unequipped)\s*:\s*Connect|\bHandle\b/.test(masked) || /["']Tool["']|["']Handle["']/.test(clean);
  for (const m of masked.matchAll(SIGNAL)) {
    const after = (m.index ?? 0) + m[0].length;
    let params: Param[];
    let body: string;
    if (masked.startsWith("function", after)) {
      const fn = readFunction(clean, masked, after);
      if (!fn) continue;
      params = fn.params;
      body = masked.slice(fn.bodyStart, fn.bodyEnd);
    } else {
      const nm = /^([A-Za-z_][\w.:]*)\s*\)/.exec(masked.slice(after));
      const loc = nm && resolver.resolve(nm[1]);
      if (!loc) continue;
      params = loc.fn.params;
      body = bodyOf(loc).masked;
    }
    const signal = m[2];
    // a hitbox library's own `Touched(hit, humanoid)` signal: Roblox passes one argument
    if (signal === "Touched" && params.length > 1) continue;
    if (!ACTS.test(body) || DISTANCE.test(body)) continue;
    // effects shown on one player's screen
    if (/\bLocalPlayer\b/.test(body) || /\bLocalPlayer\b|OnClientEvent/.test(masked)) continue;
    const touch = signal === "Touched";
    const line = lineOf(clean, m.index ?? 0);
    const evidence = (clean.split("\n")[line - 1] ?? "").trim();
    const remote = path ?? `${m[1].replace(/\s+/g, "")}.${signal}`;
    // a sword or other tool: its handle is simulated by the player holding it, so they decide what it touches
    if (touch && inTool && /:\s*TakeDamage\s*\(|\.Health\s*[-+]?=(?!=)|:\s*BreakJoints\s*\(/.test(body)) {
      out.push({
        rule: "TOOL_TOUCH_DAMAGE",
        severity: "medium",
        title: "Weapon damage trusts Touched",
        detail: "The player holding a tool controls its physics, so an exploiter can make the handle huge on their own client, or report touches that never happened, and hit people the weapon should not reach (reach, kill aura).",
        remote, file: path, line, evidence,
        fix: "On each hit, check on the server that the weapon was swung in the last moment (Activated), that the attacker's and target's root parts are within real sword reach, that both are alive, and that this target wasn't already hit by this swing. `RemoteValidator.canTarget(character, player, MAX_REACH)` covers the target checks.",
        source: "static",
      });
      continue;
    }
    // a Touched handler that only hurts or moves whoever touched it (kill bricks, teleport pads) gains an exploiter nothing
    if (touch && !/\.Value\s*[-+*]?=(?!=)|IncrementAsync|UpdateAsync|:\s*Clone\s*\(|leaderstats|[Cc]oins|[Cc]ash|[Gg]ems|SetAttribute/.test(body)) continue;
    const valuable = VALUABLE.test(body);
    const kind = touch ? "Touched" : signal.includes("Mouse") ? "ClickDetector" : signal.startsWith("Drag") ? "DragDetector" : "ProximityPrompt";
    // Roblox checks the distance itself for Triggered, and for nothing else
    const engineChecked = signal === "Triggered";
    const early = signal.startsWith("PromptButtonHold");
    const severity: Severity = !engineChecked && (touch || valuable) ? "medium" : "low";
    out.push({
      rule: "INTERACTION_NO_DISTANCE_CHECK",
      severity,
      title: `${kind} handler acts without a server-side distance check`.replace(/(ProximityPrompt)(?= handler)/, `$1 (${signal})`),
      detail: touch
        ? "Exploit tools can fire Touched for any part from anywhere on the map (and clients control their own character's physics), so a Touched handler that gives rewards or deals damage needs its own distance or position check on the server."
        : engineChecked
          ? "Roblox checks the distance for Triggered, but not that the prompt was enabled, that it was held long enough, or that the player is alive. In a Studio test, a client that set HoldDuration to 0 on its own copy triggered a 1-second prompt at once. If the prompt's part is unanchored, a player can also move it to themselves. For anything valuable, check those on the server."
          : `The server accepts ${signal} from any player at any distance, even when the ${kind} is disabled${early ? ", and whether or not the button was held for the full time" : ""}. For anything valuable, check on the server that the player's character is close, alive and allowed to use it.`,
      remote,
      file: path,
      line,
      evidence,
      fix: (early ? "Give the reward in Triggered instead of the hold events. " : "") + "Before acting, check distance on the server, e.g. `RemoteValidator.near(part, player, MAX_DISTANCE)` (or `(part.Position - root.Position).Magnitude <= MAX_DISTANCE`), plus a per-player cooldown.",
      source: "static",
    });
  }
  return out;
}
