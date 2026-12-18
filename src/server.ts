import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { auditRemote } from "./audit/audit.js";
import { generateAttacks } from "./attacks/generate.js";
import { discoveryScript } from "./attacks/luau.js";
import { checkResult, checkRun, type RunRecord, type State } from "./check/check.js";
import { writeReport } from "./report/report.js";
import { SEVERITIES, type Finding } from "./types.js";

export const VERSION = "0.1.0";

// ---------------- schemas (exported for tests) ----------------
const luauCode = z.string().min(1).max(500_000).describe("Luau source: a whole Script or just the handler function");
const remoteName = z
  .string()
  .min(1)
  .max(200)
  .describe('Remote name or full path, e.g. "BuyItem" or "ReplicatedStorage.Remotes.BuyItem"');

export const auditRemoteInput = { handler_code: luauCode, remote_name: remoteName };

export const generateAttacksInput = {
  remote_name: remoteName,
  handler_code: luauCode.optional().describe("Handler source, used to infer argument types. Optional but recommended."),
  remote_path: z.string().max(300).optional().describe("Dotted path from a service, e.g. ReplicatedStorage.Remotes.BuyItem. Defaults to a search by name."),
  remote_kind: z.enum(["RemoteEvent", "RemoteFunction"]).optional().describe("Defaults to what the handler code suggests"),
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
    rule: z.string().max(100),
    severity: z.enum(SEVERITIES),
    title: z.string().max(500),
    detail: z.string().max(5000).default(""),
    remote: z.string().max(300).optional(),
    param: z.string().max(100).optional(),
    line: z.number().int().optional(),
    evidence: z.string().max(5000).optional(),
    fix: z.string().max(5000).optional(),
    source: z.enum(["static", "dynamic"]).optional(),
    attack: z.object({ id: z.string(), description: z.string(), client_luau: z.string().optional() }).optional(),
  })
  .passthrough();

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

export function createServer(): McpServer {
  const server = new McpServer(
    { name: "rbx-remote-audit", version: VERSION },
    {
      instructions:
        "Security/QA auditor for Roblox RemoteEvents and RemoteFunctions. This server never talks to Studio. " +
        "Workflow: (1) read handler scripts with the Roblox Studio MCP (script_read / script_grep, or run discovery_luau), " +
        "(2) audit_remote for static findings, (3) generate_attacks, then with the Roblox Studio MCP: start_stop_play, " +
        "execute_luau Server server_probe_luau, execute_luau Client client_attack_luau, execute_luau Server collect_luau, " +
        "(4) check_run on the collected JSON, (5) write_report with all findings, then stop the playtest. " +
        "Only audit places the user owns, only in Studio playtests, never live servers. Do not edit the user's scripts unless asked.",
    },
  );

  server.registerTool(
    "audit_remote",
    {
      title: "Static audit of a remote handler",
      description:
        "Statically checks Luau server handler code (OnServerEvent / OnServerInvoke) for exploitable patterns: missing typeof checks, " +
        "client-sent prices/amounts/targets, client-passed Instances (other players' objects), missing NaN/inf/range checks, no per-player rate limit, " +
        "no state/affordability checks, unbounded strings/tables, code execution. Returns findings with severity, line, evidence and a suggested fix.",
      inputSchema: auditRemoteInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ handler_code, remote_name }) => json(auditRemote(handler_code, remote_name)),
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
      annotations: { readOnlyHint: true, openWorldHint: false },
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
      annotations: { readOnlyHint: true, openWorldHint: false },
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
        "Returns per-attack verdicts plus `findings` ready for write_report.",
      inputSchema: checkRunInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ results_json, attacks, ignore_keys }) => {
      let parsed: { remote?: string; attacks: RunRecord[] };
      try {
        parsed = JSON.parse(results_json);
      } catch (e) {
        return { isError: true, content: [{ type: "text" as const, text: `results_json is not valid JSON: ${(e as Error).message}` }] };
      }
      const details = Object.fromEntries(
        (attacks ?? []).map((a) => [a.id, { description: a.description as string | undefined, fire_luau: a.fire_luau as string | undefined }]),
      );
      return json(checkRun(parsed, regexes(ignore_keys), details));
    },
  );

  server.registerTool(
    "write_report",
    {
      title: "Write a Markdown security report",
      description: "Turns static and playtest findings into a Markdown report: summary table, then each issue with severity, evidence, the exact attack and a suggested fix.",
      inputSchema: writeReportInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ findings, title, place, notes }) => ({
      content: [{ type: "text" as const, text: writeReport(findings as Finding[], { title, place, notes }) }],
    }),
  );

  server.registerTool(
    "discovery_luau",
    {
      title: "Luau to list remotes and handler scripts",
      description:
        "Returns read-only Luau that lists every RemoteEvent/RemoteFunction and every script that mentions OnServerEvent/OnServerInvoke. " +
        "Run it with the Roblox Studio MCP execute_luau, then read the scripts with script_read.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => ({ content: [{ type: "text" as const, text: discoveryScript() }] }),
  );

  return server;
}
