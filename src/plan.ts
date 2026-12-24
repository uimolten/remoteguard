import { SEVERITY_MEANING } from "./audit/impact.js";
import { MODULE_INSTALL } from "./modules.js";

export type AuditMode = "fix" | "report_only" | "recent_changes";

export const ZERO_TRUST_RULES = `# RemoteGuard zero-trust rules for Roblox

The server is the only thing you control. Everything a client sends, and everything in a place a client can see, belongs to the exploiter.

1. **Every remote argument is hostile.** Check its runtime type with \`typeof\` (Luau type annotations are erased at runtime). Reject NaN (\`x ~= x\`), \`math.huge\`, negatives, fractions and out-of-range numbers. Cap string length and table size. Use \`RemoteValidator\`.
2. **Never take prices, amounts, rewards, damage or results from the client.** The client sends *what it wants* (an item id); the server decides *what it costs and what it gets* from its own tables.
3. **Client-passed Instances are untrusted pointers.** Check class (\`IsA\`), ownership (an OwnerUserId attribute, or the player's own Backpack/Character), and distance from the player's character. Prefer ids that the server resolves itself.
4. **Re-check distance and state on the server.** Remotes, ClickDetectors, Touched and most ProximityPrompt events can be faked from far away (Roblox itself checks the distance only for \`Triggered\`, and never how long the prompt was held). Check reach (\`RemoteValidator.near\` / \`canTarget\`), that the player is alive, the round/phase, cooldowns and ownership.
5. **Rate-limit every remote per player, and change the balance or flag before you wait.** Between a check and \`task.wait\`, a DataStore call or \`InvokeServer\`, a second call passes the same check. A token bucket (\`RateLimiter\`) that drops extra calls. Don't auto-kick or ban: laggy players send bursts too.
6. **Balances never go negative.** Check \`balance >= cost\` before subtracting, in the same server step.
7. **DataStores: UpdateAsync, pcall, retries, BindToClose, session locking.** Never save a value the client sent. Never let the client choose a DataStore key. Use \`SafeDataStore\` or a session-locking library such as ProfileStore.
8. **ProcessReceipt:** look up the buyer with \`GetPlayerByUserId(receipt.PlayerId)\`, grant by \`receipt.ProductId\`, save (in pcall) *before* returning \`PurchaseGranted\`, return \`NotProcessedYet\` on any failure, and remember \`PurchaseId\` so retries don't grant twice.
9. **Clients can read everything in ReplicatedStorage, ReplicatedFirst, Workspace, StarterGui, StarterPlayer and StarterPack.** No webhooks, API keys, admin lists or server logic there. Secrets go in Roblox Secrets (\`HttpService:GetSecret\`), server code in ServerScriptService/ServerStorage.
10. **No code from outside your place.** No \`require(<asset id>)\`, \`loadstring\`, \`getfenv/setfenv\` or \`InsertService:LoadAsset\` at runtime. Read every script that comes with a free model.
11. **Admin, gamepass and group checks happen on the server**, every time the thing they unlock is used. A check in a LocalScript only decides what the UI shows: exploiters skip it, fire the remote themselves, and walk (or noclip) through doors that only open on their screen.
12. **Filter all player text others can see.** Pet names, signs, bios, custom chat: run them through \`TextService:FilterStringAsync\` and \`GetNonChatStringForBroadcastAsync\` on the server (\`SafeText\`), and refilter saved text when you show it again. Roblox removes games that don't.
13. **Clients own their character's movement.** Never move a character to a position the client sent; let it pick a checkpoint id the server looks up. Check speed, flying and noclip on the server (\`MovementGuard\`) and set players back instead of kicking. Anti-cheats in LocalScripts get deleted.
14. **Don't make web requests the client controls.** No client-chosen URLs; escape (\`HttpService:UrlEncode\`) or allow-list client values in URLs; rate-limit and cap anything forwarded to a webhook.
15. **Never let the client pick a name you index with.** \`stats[name] += 1\` and \`Module[action]()\` need an allow-list.
16. **A closed purchase prompt is not a purchase.** Only ProcessReceipt / BindReceiptHandler proves a developer product was paid for. A gamepass free trial makes \`UserOwnsGamePassAsync\` true, so don't save permanent rewards from it.
17. **Know admins by UserId**, never by Name or DisplayName, and don't trust teleport data that passed through a client.
18. **Only test your own games, in Studio playtests.** Never attack live servers or other people's games.
`;

const SEVERITY_GUIDE = Object.entries(SEVERITY_MEANING)
  .filter(([s]) => s !== "info")
  .map(([s, m]) => `- **${s.toUpperCase()}**: ${m}`)
  .join("\n");

/**
 * The step-by-step plan the AI follows for "check my game for exploits", so the user never needs to know tool names.
 */
export function planAudit(mode: AuditMode = "fix", opts: { studio?: boolean; scope?: string } = {}): { mode: AuditMode; steps: string[]; severity_guide: string; rules: string } {
  const studio = opts.studio !== false;
  const steps: string[] = [];
  const scope = opts.scope ? ` Limit the audit to: ${opts.scope}.` : "";

  steps.push(
    `Confirm with the user that this is their own game and that you will only test it in a Studio playtest (never live servers).${scope}`,
  );
  if (mode === "recent_changes") {
    steps.push(
      "Find what changed. In a Rojo/git project run `git status --porcelain` and `git diff --name-only HEAD` (plus untracked .lua/.luau files). Otherwise use the scripts you created or edited in this conversation. Only those scripts are in scope; say which ones you found.",
    );
  }
  if (studio) {
    steps.push(
      "Discover: call `discovery_luau` and run its Luau with the Roblox Studio MCP `execute_luau` (edit mode is fine). It lists every RemoteEvent/RemoteFunction/UnreliableRemoteEvent and the scripts that handle them. Then call `inventory_luau` (include_source=true, page through with offset/limit for big games) and run it the same way to get every script's path and source.",
    );
  } else {
    steps.push(
      "Discover: this is a project on disk. Run `npx remoteguard-mcp scan <folder> --json` (it reads every .lua/.luau file and the Rojo project file) or read the scripts yourself and pass them to the tools.",
    );
  }
  steps.push(
    "Static checks: call `audit_scripts` with the scripts (or the inventory JSON). It runs the remote audit (every handler, including Knit services, networking-library wrappers, ModuleScript handlers and ProcessReceipt), the backdoor scan, the exposure scan, the DataStore audit, the distance checks and the client-trust check (gamepass/admin checks and anti-cheats that only run in LocalScripts), and the timing and logic checks (check-then-wait races, purchases trusted from the wrong signal, admins by name) in one go. If the game has its own validation or cooldown helpers, name them in `validators` and `rate_limiters`. Pass the LocalScripts too, so client-side checks can be matched with their server handlers. For one area you can use `audit_remote`, `scan_backdoors`, `scan_exposure`, `audit_datastore` or `scan_client_trust` directly.",
  );
  if (studio && mode !== "report_only") {
    steps.push(
      "Confirm the worst remote findings in a playtest: for each remote with critical/high findings, call `generate_attacks` (pass the handler code and the remote's full path). With the Studio MCP: `start_stop_play` to start, `execute_luau` Server with `server_probe_luau`, `execute_luau` Client with `client_attack_luau`, `execute_luau` Server with `collect_luau`, then `check_run` on the JSON. Stop the playtest when done. Never run attacks outside Studio.",
    );
  } else if (studio && mode === "report_only") {
    steps.push("Optional: confirm the worst remote findings in a playtest with `generate_attacks` + `check_run` (Studio playtest only). Skip if the user only wants a report.");
  }
  steps.push(
    "Report: call `write_report` with all findings (static and playtest). Present it ranked CRITICAL > HIGH > MEDIUM > LOW. For each issue lead with the plain-language `exploit_scenario` (e.g. \"an exploiter could give themselves unlimited coins\"), then where it is (script/remote and line), then how to fix it. Keep it short for big games: group repeated issues.",
  );
  if (mode === "fix" || mode === "recent_changes") {
    steps.push(
      `Offer fixes, don't apply them yet: for each handler with findings, call \`suggest_fix\` and show the user the diff, the TODO constants to tune and the \`manual\` steps. ${MODULE_INSTALL} Only after the user approves, apply the patch (Studio MCP script editing, or edit the file in a Rojo project). RemoteGuard never edits scripts itself.`,
      "After applying, re-run `audit_remote` (or `audit_scripts`) on the patched code and, if Studio is available, start a new playtest, run the Luau from `replay_attacks` with the `replay_case` that `check_run` returned, and pass the output to `prove_fix`. Tell the user what is fixed and what still needs their decision.",
    );
  } else {
    steps.push("Do not change any scripts. End with the ranked report and offer to generate fixes with `suggest_fix` if the user wants them.");
  }
  return { mode, steps: steps.map((s, i) => `${i + 1}. ${s}`), severity_guide: SEVERITY_GUIDE, rules: "See the remoteguard://rules/zero-trust resource (or the zero_trust_rules tool) for the rules every fix follows." };
}

export function planText(mode: AuditMode, opts: { studio?: boolean; scope?: string } = {}): string {
  const p = planAudit(mode, opts);
  const intro =
    mode === "report_only"
      ? "Run a full RemoteGuard security audit of this Roblox game and produce a report only. Do not modify any scripts."
      : mode === "recent_changes"
        ? "Run a RemoteGuard security audit of only the scripts that changed in this session or since the last git commit, then offer fixes."
        : "Check this Roblox game for exploits with RemoteGuard, then offer fixes the user can review and apply.";
  return `${intro}\n\nFollow these steps:\n${p.steps.join("\n")}\n\nSeverity, in plain language:\n${p.severity_guide}\n\n${ZERO_TRUST_RULES}`;
}
