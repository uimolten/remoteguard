import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { auditRemote } from "./audit/audit.js";
import { generateAttacks } from "./attacks/generate.js";
import { discoveryScript, inventoryScript } from "./attacks/luau.js";
import { checkResult, checkRun, type RunRecord, type State } from "./check/check.js";
import { suggestFix } from "./fix/fix.js";
import { compare } from "./baseline.js";
import { withConfig } from "./config.js";
import { fromAny, standardize } from "./format.js";
import { applyIgnores } from "./suppress.js";
import { makeReplayCase, parseReplayCase, proveFix, replayScripts } from "./replay.js";
import { template, TEMPLATE_KINDS, TEMPLATES } from "./templates.js";
import { MODULE_INSTALL, MODULE_NAMES, MODULES, moduleSource } from "./modules.js";
import { planAudit, planText, ZERO_TRUST_RULES } from "./plan.js";
import { writeReport } from "./report/report.js";
import { auditScripts, CHECKS, parseInventory } from "./scan/all.js";
import { scanBackdoors } from "./scan/backdoor.js";
import { scanClientTrust } from "./scan/clienttrust.js";
import { auditDataStores } from "./scan/datastore.js";
import { scanExposure } from "./scan/exposure.js";
import type { ScriptInput } from "./scan/scripts.js";
import { SEVERITIES, type Finding } from "./types.js";

export const VERSION = "0.3.0";

// ---------------- schemas (exported for tests) ----------------
const luauCode = z.string().min(1).max(500_000).describe("Luau source: a whole Script or just the handler function");
const remoteName = z
  .string()
  .min(1)
  .max(200)
  .describe('Remote name or full path, e.g. "BuyItem" or "ReplicatedStorage.Remotes.BuyItem"');

const compact = z.boolean().optional().describe("Compact output for big games: drops detail/evidence/attack Luau from each finding");
const minSeverity = z.enum(SEVERITIES).optional().describe("Only return findings at or above this severity");

const fnNames = z.array(z.string().regex(/^[A-Za-z_]\w*(?:[.:][A-Za-z_]\w*)*(?:[.:]\*)?$/).max(200)).max(100).optional();
const own = {
  validators: fnNames.describe('The project\'s own validation functions, e.g. ["Guard.positiveInt", "Check.*"]. Values passed to them count as validated.'),
  rate_limiters: fnNames.describe('The project\'s own rate limit functions, e.g. ["Throttle.allow"]'),
};

export const auditRemoteInput = { handler_code: luauCode, remote_name: remoteName, compact, ...own };

const scriptInput = z
  .object({
    path: z.string().min(1).max(500).describe("Instance path, e.g. ReplicatedStorage.Shared.Config, or a file path"),
    source: z.string().max(500_000),
    class: z.enum(["Script", "LocalScript", "ModuleScript"]).optional(),
    run_context: z.string().max(20).optional(),
    depth: z.number().int().min(0).optional(),
    inside_models: z.number().int().min(0).optional(),
  })
  .passthrough();

export const scriptsInput = {
  scripts: z.array(scriptInput).max(5000).optional().describe("Scripts to check: {path, source, class?}"),
  inventory_json: z.string().max(20_000_000).optional().describe("The JSON printed by inventory_luau (include_source=true). Use instead of `scripts`."),
  compact,
  min_severity: minSeverity,
  limit: z.number().int().min(1).max(5000).optional().describe("Return at most this many findings (most severe first)"),
};

export const generateAttacksInput = {
  remote_name: remoteName,
  handler_code: luauCode.optional().describe("Handler source, used to infer argument types. Optional but recommended."),
  remote_path: z.string().max(300).optional().describe("Dotted path from a service, e.g. ReplicatedStorage.Remotes.BuyItem. Defaults to a search by name."),
  remote_kind: z.enum(["RemoteEvent", "RemoteFunction", "UnreliableRemoteEvent"]).optional().describe("Defaults to what the handler code suggests"),
  baseline_args: z.array(z.string().max(2000)).max(10).optional().describe('Luau expressions for one legitimate call, e.g. ["\\"Sword\\""]. Needed to measure rate limits.'),
  watch: z.array(z.string().max(300)).max(20).optional().describe("Extra instance paths to snapshot, e.g. Workspace.Plots or ServerStorage.PlayerData"),
  burst_count: z.number().int().min(5).max(500).optional().describe("Calls in the spam-burst attack (default 40)"),
  settle_seconds: z.number().min(0.05).max(5).optional().describe("Wait after each attack before the after-snapshot (default 0.35)"),
  max_attacks: z.number().int().min(3).max(500).optional().describe("Cap the attack count (baseline and burst are always kept)"),
};

const stateValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const state = z.record(z.string(), stateValue).describe("Flat key -> value snapshot, as produced by the server probe");
const attackInfo = z
  .object({
    id: z.string().max(200),
    category: z.string().max(100).optional(),
    expect: z.enum(["baseline", "no_change", "bounded"]).optional(),
    description: z.string().max(2000).optional(),
    targets: z.string().max(200).optional(),
    sent: z.number().int().min(0).optional(),
    received: z.number().int().min(0).optional(),
    client_errors: z.array(z.string()).optional(),
    returns: z.array(z.string()).optional(),
  })
  .passthrough();

export const checkResultInput = {
  before: state,
  after: state,
  attack: attackInfo,
  baseline_before: state.optional().describe("Snapshot before a legitimate call (for spam-burst checks)"),
  baseline_after: state.optional().describe("Snapshot after a legitimate call (for spam-burst checks)"),
  ignore_keys: z.array(z.string().max(200)).max(50).optional().describe("Regexes for state keys to ignore (e.g. timers that change by themselves)"),
};

export const checkRunInput = {
  results_json: z.string().min(2).max(5_000_000).describe("The JSON string returned by collect_luau"),
  attacks: z
    .array(z.object({ id: z.string(), description: z.string().optional(), fire_luau: z.string().optional() }).passthrough())
    .optional()
    .describe("The `attacks` array from generate_attacks, so findings include the exact attack Luau"),
  ignore_keys: z.array(z.string().max(200)).max(50).optional(),
};

const findingSchema = z
  .object({
    id: z.string().max(200).optional(),
    rule: z.string().max(100).optional(),
    severity: z.enum(SEVERITIES),
    title: z.string().max(500),
    detail: z.string().max(5000).optional(),
    path: z.string().max(500).optional(),
    file: z.string().max(500).optional(),
    category: z.string().max(100).optional(),
    exploit_scenario: z.string().max(5000).optional(),
    fix_instructions: z.string().max(5000).optional(),
    suggested_module: z.string().max(100).optional(),
    impact: z.string().max(5000).optional(),
    remote: z.string().max(300).optional(),
    param: z.string().max(100).optional(),
    line: z.number().int().optional(),
    evidence: z.string().max(5000).optional(),
    fix: z.string().max(5000).optional(),
    source: z.enum(["static", "dynamic"]).optional(),
    attack: z.object({ id: z.string(), description: z.string(), client_luau: z.string().optional(), untested: z.boolean().optional() }).optional(),
  })
  .passthrough();

export const suggestFixInput = {
  handler_code: luauCode,
  remote_name: remoteName.optional().describe("Only fix the handler(s) for this remote. Default: every handler in the code."),
  findings: z
    .array(z.object({ rule: z.string().max(100), param: z.string().max(100).optional(), severity: z.enum(SEVERITIES) }).passthrough())
    .max(500)
    .optional()
    .describe("Only fix these findings (from audit_remote). Default: re-audit and fix everything at or above min_severity."),
  min_severity: minSeverity.describe("Default medium"),
};

export const writeReportInput = {
  findings: z.array(findingSchema).max(1000).describe("Findings from audit_remote and/or check_run"),
  title: z.string().max(200).optional(),
  place: z.string().max(200).optional().describe("Place name / id for the header"),
  notes: z.string().max(5000).optional(),
};

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function regexes(list?: string[]): RegExp[] {
  return (list ?? []).flatMap((s) => {
    try {
      return [new RegExp(s)];
    } catch {
      return [];
    }
  });
}

function text(t: string) {
  return { content: [{ type: "text" as const, text: t }] };
}

function fail(msg: string) {
  return { isError: true, content: [{ type: "text" as const, text: msg }] };
}

type ScriptsArgs = { scripts?: ScriptInput[]; inventory_json?: string };

function loadScripts(a: ScriptsArgs): ScriptInput[] | string {
  const list: ScriptInput[] = [...(a.scripts ?? [])];
  if (a.inventory_json) {
    try {
      list.push(...parseInventory(a.inventory_json));
    } catch (e) {
      return `inventory_json is not valid: ${(e as Error).message}`;
    }
  }
  if (!list.length) return "Pass `scripts` ([{path, source}]) or `inventory_json` (the output of inventory_luau with include_source=true).";
  return list;
}

function scanTool(run: (s: ScriptInput[]) => { scripts_scanned: number; findings: Finding[] }) {
  return async (a: ScriptsArgs & { compact?: boolean; min_severity?: (typeof SEVERITIES)[number]; limit?: number }) => {
    const scripts = loadScripts(a);
    if (typeof scripts === "string") return fail(scripts);
    const r = run(scripts);
    const extra = "handlers" in r ? { handlers: (r as { handlers: unknown }).handlers } : {};
    return json({ scripts_scanned: r.scripts_scanned, ...standardize(r.findings, a), ...extra });
  };
}

const RO = { readOnlyHint: true, openWorldHint: false } as const;
const planMode = z.enum(["fix", "report_only", "recent_changes"]);

export function createServer(): McpServer {
  const server = new McpServer(
    { name: "remoteguard", version: VERSION },
    {
      instructions:
        "Security auditor for Roblox games: remotes (RemoteEvent, UnreliableRemoteEvent, RemoteFunction, Knit, wrapper modules, ByteNet-style packets), " +
        "ProcessReceipt and DataStore economy code, backdoors, exposed secrets and missing distance checks. This server never talks to Studio and never edits scripts. " +
        "Start with plan_audit (or the remoteguard-audit / full-security-audit / audit-recent-changes prompts): it returns the whole step-by-step plan. " +
        "Short version: run inventory_luau with the Roblox Studio MCP execute_luau, pass its JSON to audit_scripts, " +
        "then optionally confirm remote findings with generate_attacks + check_run in a Studio playtest, write_report, and suggest_fix for patches. " +
        "Show patches to the user and apply them only after they approve. " +
        "Only audit places the user owns, only in Studio playtests, never live servers.",
    },
  );

  server.registerTool(
    "plan_audit",
    {
      title: "Plan a full security audit",
      description:
        "Returns the full step-by-step plan for auditing the user's game: discover scripts and remotes, audit each, run playtest attacks, report, offer fixes. " +
        "Includes plain-language severity explanations and the zero-trust rules. mode: fix (default; ends by offering patches), report_only, recent_changes (only scripts changed this session / since the last commit).",
      inputSchema: {
        mode: planMode.optional(),
        studio: z.boolean().optional().describe("Is the Roblox Studio MCP connected? Default true. False plans a file-only audit (e.g. a Rojo project)."),
        scope: z.string().max(500).optional().describe("Optional focus, e.g. 'the shop' or 'ServerScriptService.Combat'"),
      },
      annotations: RO,
    },
    async ({ mode, studio, scope }) => json(planAudit(mode ?? "fix", { studio, scope })),
  );

  server.registerTool(
    "audit_remote",
    {
      title: "Static audit of a remote handler",
      description:
        "Statically checks Luau server handler code (OnServerEvent / OnServerInvoke / Knit client methods / wrapper modules / ProcessReceipt) for exploitable patterns: missing typeof checks, " +
        "client-sent prices/amounts/targets, client-passed Instances (other players' objects), missing NaN/inf/range checks, no per-player rate limit, " +
        "no state/affordability checks, missing distance checks, client-controlled DataStore writes, receipt misuse, unbounded strings/tables, code execution. " +
        "Returns findings in the standard format (id, severity, category, path, line, exploit_scenario, suggested_module, fix_instructions).",
      inputSchema: auditRemoteInput,
      annotations: RO,
    },
    async ({ handler_code, remote_name, compact, validators, rate_limiters }) => {
      const r = withConfig({ validators, rate_limiters }, () => auditRemote(handler_code, remote_name));
      const { findings, ignored } = applyIgnores(r.findings, handler_code);
      return json({ remote: r.remote, handlers: r.handlers, ...standardize(findings, { compact }), ...(ignored.length ? { ignored } : {}) });
    },
  );

  server.registerTool(
    "audit_scripts",
    {
      title: "Audit many scripts at once (whole game)",
      description:
        "Runs every check over a set of scripts: remote handlers (incl. handlers in ModuleScripts), backdoors, exposed secrets, DataStore/receipt economy, distance checks, client-only checks, server logic (check-then-wait races, faked purchase events, teleport data). " +
        "Pass `inventory_json` from inventory_luau, or `scripts` [{path, source, class?}]. `checks` narrows it. Use compact=true and min_severity for big games.",
      inputSchema: {
        ...scriptsInput,
        ...own,
        checks: z.array(z.enum(CHECKS)).optional().describe("Default: all"),
        previous_ids: z.array(z.string().max(300)).max(5000).optional().describe("Finding ids from an earlier audit. Adds `compared`: what is new, fixed and remaining."),
      },
      annotations: RO,
    },
    async (a) => {
      const scripts = loadScripts(a);
      if (typeof scripts === "string") return fail(scripts);
      const r = auditScripts(scripts, a.checks ?? CHECKS, { validators: a.validators, rate_limiters: a.rate_limiters });
      const cmp = a.previous_ids && compare(a.previous_ids, standardize(r.findings).findings);
      return json({
        scripts_scanned: r.scripts_scanned,
        ...standardize(r.findings, a),
        ...(r.ignored.length ? { ignored: r.ignored } : {}),
        ...(cmp ? { compared: { new: cmp.new.map((f) => f.id), fixed: cmp.fixed, remaining: cmp.remaining.map((f) => f.id) } } : {}),
        handlers: r.handlers,
      });
    },
  );

  server.registerTool(
    "scan_backdoors",
    {
      title: "Scan for backdoors",
      description:
        "Pattern-based backdoor scan (no list of known-bad ids): require(<numeric asset id>), loadstring, getfenv/setfenv, InsertService:LoadAsset, " +
        "long escaped/encoded/byte strings, and scripts hidden deep inside models or with disguised names. Free models are the usual source.",
      inputSchema: scriptsInput,
      annotations: RO,
    },
    scanTool(scanBackdoors),
  );

  server.registerTool(
    "scan_exposure",
    {
      title: "Scan for exposed secrets and client-visible server logic",
      description:
        "Finds hardcoded Discord webhooks, API keys/tokens and admin UserId lists, and server-logic ModuleScripts in client-visible containers. " +
        "Clients can read everything in ReplicatedStorage, ReplicatedFirst, Workspace, StarterGui, StarterPlayer and StarterPack, so anything there is public.",
      inputSchema: scriptsInput,
      annotations: RO,
    },
    scanTool(scanExposure),
  );

  server.registerTool(
    "scan_client_trust",
    {
      title: "Find checks that only run on the client",
      description:
        "Looks at LocalScripts (and client modules) for protections exploiters can skip: gamepass/group/admin checks that open doors, teleport, give tools or fire a remote, " +
        "anti-cheats that kick from the client, and leaderstat/tool changes that never replicate. When server scripts are passed too, it checks whether the server handler " +
        "for a client-gated remote repeats the check (high if it doesn't). Pass the whole inventory so it can cross-check.",
      inputSchema: scriptsInput,
      annotations: RO,
    },
    scanTool((s) => scanClientTrust(s)),
  );

  server.registerTool(
    "audit_datastore",
    {
      title: "Audit DataStore and purchase code",
      description:
        "Checks DataStore/economy code: SetAsync overwriting player data instead of UpdateAsync, calls without pcall, no BindToClose save, no session locking, " +
        "MarketplaceService.ProcessReceipt misuse (no product check, unverified player, granting before the save) and client-controlled DataStore keys/values.",
      inputSchema: scriptsInput,
      annotations: RO,
    },
    scanTool(auditDataStores),
  );

  server.registerTool(
    "suggest_fix",
    {
      title: "Suggest a minimal patch for a handler",
      description:
        "Returns a patched copy of the handler code plus a unified diff, with minimal changes that use the RemoteGuard security modules " +
        "(RemoteValidator, RateLimiter, SafeDataStore, SafeText). Also lists steps that need a human decision, which modules to install, and a re-audit of the patched code. " +
        "It never writes to scripts: show the diff to the user and apply it (e.g. with the Studio MCP) only after they approve.",
      inputSchema: suggestFixInput,
      annotations: RO,
    },
    async ({ handler_code, remote_name, findings, min_severity }) =>
      json(suggestFix(handler_code, { remote_name, findings: findings as Finding[] | undefined, min_severity })),
  );

  server.registerTool(
    "get_security_module",
    {
      title: "Get a RemoteGuard security module (Luau)",
      description:
        "Returns the Luau source of a security module that suggest_fix patches rely on: RemoteValidator (types, ranges, NaN/inf, string length, ownership, distance), " +
        "RateLimiter (per-player token bucket that drops excess requests, never kicks), SafeDataStore (UpdateAsync, retries, BindToClose), " +
        "SafeText (TextService filtering for player text others see), MovementGuard (server-side speed/fly/noclip checks that set players back, never kick). " +
        "Install it as a ModuleScript in ServerScriptService.RemoteGuard after the user approves.",
      inputSchema: { name: z.enum(MODULE_NAMES as [string, ...string[]]) },
      annotations: RO,
    },
    async ({ name }) => text(`-- ${MODULES[name as keyof typeof MODULES]}\n-- ${MODULE_INSTALL}\n\n${moduleSource(name)}`),
  );

  server.registerTool(
    "zero_trust_rules",
    {
      title: "Zero-trust rules for Roblox remotes",
      description: "The rules RemoteGuard checks against, in plain language. Same as the remoteguard://rules/zero-trust resource, for clients without resource support.",
      inputSchema: {},
      annotations: RO,
    },
    async () => text(ZERO_TRUST_RULES),
  );

  server.registerTool(
    "generate_attacks",
    {
      title: "Generate playtest attacks + server probe",
      description:
        "Builds attack cases for a remote (wrong types, nil, NaN/inf/negative/huge numbers, long strings, tables, other players' instances, core instances, spam bursts) " +
        "and returns ready-to-run Luau: server_probe_luau (run on Server: records what reached the server and before/after state incl. leaderstats, attributes, inventory, " +
        "a decoy 'other player'), client_attack_luau (run on Client: fires every attack), collect_luau and cleanup_luau. " +
        "Run them through the Roblox Studio MCP execute_luau during a solo playtest only.",
      inputSchema: generateAttacksInput,
      annotations: RO,
    },
    async ({ remote_name, handler_code, ...opts }) => json(generateAttacks(remote_name, handler_code ?? "", opts)),
  );

  server.registerTool(
    "check_result",
    {
      title: "Judge one attack",
      description:
        "Compares before/after state snapshots for one attack and decides if it changed something it shouldn't have " +
        "(currency gained on invalid input, NaN/inf written to state, negative balances, another player's objects changed, core containers destroyed, " +
        "spam bursts that scale with call count). Returns verdict, severity, reasons and the exact changes.",
      inputSchema: checkResultInput,
      annotations: RO,
    },
    async ({ before, after, attack, baseline_before, baseline_after, ignore_keys }) => {
      const ignore = regexes(ignore_keys);
      const base =
        baseline_before && baseline_after
          ? checkResult(baseline_before as State, baseline_after as State, { id: "baseline", expect: "baseline" }, [], ignore).changes
          : [];
      return json(checkResult(before as State, after as State, attack, base, ignore));
    },
  );

  server.registerTool(
    "check_run",
    {
      title: "Judge a whole attack run",
      description:
        "Takes the JSON from collect_luau and runs check_result on every attack, using the baseline call to judge spam bursts. " +
        "Returns per-attack verdicts plus `findings` (standard format) ready for write_report, and `replay_case` when attacks got through: " +
        "save it (e.g. as a JSON file next to the project) and use replay_attacks + prove_fix after the fix.",
      inputSchema: checkRunInput,
      annotations: RO,
    },
    async ({ results_json, attacks, ignore_keys }) => {
      let parsed: { remote?: string; attacks: RunRecord[] };
      try {
        parsed = JSON.parse(results_json);
      } catch (e) {
        return fail(`results_json is not valid JSON: ${(e as Error).message}`);
      }
      const details = Object.fromEntries(
        (attacks ?? []).map((a) => [a.id, { description: a.description as string | undefined, fire_luau: a.fire_luau as string | undefined }]),
      );
      const r = checkRun(parsed, regexes(ignore_keys), details);
      const replay_case = makeReplayCase(r, (attacks ?? []) as never);
      return json({ ...r, findings: standardize(r.findings).findings, ...(replay_case ? { replay_case } : {}) });
    },
  );

  server.registerTool(
    "replay_attacks",
    {
      title: "Fire the same attacks again after a fix",
      description:
        "Takes a `replay_case` from check_run (the normal call plus every attack that got through) and returns the Luau to run exactly those attacks again in a new Studio playtest. " +
        "Use it after the user approved and applied a fix, then judge the result with prove_fix. Also good as a regression test before each release.",
      inputSchema: {
        case_json: z.string().min(2).max(5_000_000).describe("The replay_case object from check_run, as JSON"),
        watch: z.array(z.string().max(300)).max(20).optional().describe("Extra instance paths to snapshot (use the same ones as the first run)"),
      },
      annotations: RO,
    },
    async ({ case_json, watch }) => {
      try {
        return json(replayScripts(parseReplayCase(case_json), watch));
      } catch (e) {
        return fail(`case_json is not valid: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "prove_fix",
    {
      title: "Before and after: did the fix work?",
      description:
        "Compares a replay with the first run, attack by attack: \"was exploitable, now blocked\" or \"still works\". Also checks that a normal call still does what it did, " +
        "so a fix that just breaks the remote doesn't pass. Returns a verdict (fixed, still_exploitable, blocked_but_normal_use_changed, incomplete) and a Markdown table for the user.",
      inputSchema: {
        case_json: z.string().min(2).max(5_000_000).describe("The same replay_case that was given to replay_attacks"),
        results_json: z.string().min(2).max(5_000_000).describe("The JSON from collect_luau after the replay"),
        ignore_keys: z.array(z.string().max(200)).max(50).optional(),
      },
      annotations: RO,
    },
    async ({ case_json, results_json, ignore_keys }) => {
      try {
        return json(proveFix(parseReplayCase(case_json), JSON.parse(results_json), regexes(ignore_keys)));
      } catch (e) {
        return fail(`Could not read the input: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "secure_remote_template",
    {
      title: "Start a new remote from a secure handler",
      description:
        "Returns a complete server handler for a common kind of remote, with validation, rate limits and server-side rules already in place. Use it when writing a NEW remote, then fill in the TODOs. Kinds: " +
        TEMPLATE_KINDS.map((k) => `${k} (${TEMPLATES[k]})`).join(" "),
      inputSchema: { kind: z.enum(TEMPLATE_KINDS as [string, ...string[]]) },
      annotations: RO,
    },
    async ({ kind }) => json({ kind, ...template(kind), install: MODULE_INSTALL }),
  );

  server.registerTool(
    "write_report",
    {
      title: "Write a Markdown security report",
      description:
        "Turns static and playtest findings (standard or legacy format, from any RemoteGuard tool) into a Markdown report ranked CRITICAL/HIGH/MEDIUM/LOW: " +
        "summary table, then each issue with what could happen, evidence, the exact attack and a suggested fix.",
      inputSchema: writeReportInput,
      annotations: RO,
    },
    async ({ findings, title, place, notes }) => text(writeReport(findings.map((f) => fromAny(f as never)), { title, place, notes })),
  );

  server.registerTool(
    "discovery_luau",
    {
      title: "Luau to list remotes and handler scripts",
      description:
        "Returns read-only Luau that lists every RemoteEvent/UnreliableRemoteEvent/RemoteFunction and every script that mentions OnServerEvent/OnServerInvoke. " +
        "Run it with the Roblox Studio MCP execute_luau, then read the scripts with script_read.",
      inputSchema: {},
      annotations: RO,
    },
    async () => text(discoveryScript()),
  );

  server.registerTool(
    "inventory_luau",
    {
      title: "Luau to list every script (with source) for audit_scripts",
      description:
        "Returns read-only Luau (Studio only) that prints JSON listing every Script/LocalScript/ModuleScript in the main services with path, class, depth inside models " +
        "and, with include_source, the source. Run it with the Roblox Studio MCP execute_luau and pass the printed JSON to audit_scripts. Page with offset/limit for big games.",
      inputSchema: {
        include_source: z.boolean().optional().describe("Default true"),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(2000).optional().describe("Default 200 scripts per page"),
        max_source_chars: z.number().int().min(1000).max(1_000_000).optional().describe("Per-script cap, default 200000"),
      },
      annotations: RO,
    },
    async ({ include_source, offset, limit, max_source_chars }) =>
      text(inventoryScript({ include_source: include_source ?? true, offset: offset ?? 0, limit: limit ?? 200, max_source_chars: max_source_chars ?? 200_000 })),
  );

  for (const name of MODULE_NAMES) {
    server.registerResource(
      `module-${name}`,
      `remoteguard://modules/${name}.luau`,
      { title: `${name}.luau`, description: MODULES[name], mimeType: "text/x-luau" },
      async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/x-luau", text: moduleSource(name) }] }),
    );
  }
  server.registerResource(
    "zero-trust-rules",
    "remoteguard://rules/zero-trust",
    { title: "Zero-trust rules for Roblox remotes", description: "What RemoteGuard checks, in plain language", mimeType: "text/markdown" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: ZERO_TRUST_RULES }] }),
  );

  const prompts: [string, string, string, "fix" | "report_only" | "recent_changes"][] = [
    ["remoteguard-audit", "Audit my game and offer fixes", "One step: discover remotes and scripts, audit each, confirm with playtest attacks, report, then offer patches (applied only after you approve).", "fix"],
    ["full-security-audit", "Full security audit (report only)", "Report only: every check, ranked CRITICAL/HIGH/MEDIUM/LOW, with plain-language exploit scenarios. Changes nothing.", "report_only"],
    ["audit-recent-changes", "Audit recent changes", "Audit only scripts changed in this session or since the last git commit.", "recent_changes"],
  ];
  for (const [name, title, description, mode] of prompts) {
    server.registerPrompt(
      name,
      { title, description, argsSchema: { scope: z.string().max(500).optional().describe("Optional focus, e.g. 'the shop'") } },
      async ({ scope }) => ({
        description,
        messages: [{ role: "user" as const, content: { type: "text" as const, text: planText(mode, { scope }) } }],
      }),
    );
  }

  return server;
}
