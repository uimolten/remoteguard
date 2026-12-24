import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";

let client: Client;

beforeAll(async () => {
  const server = createServer();
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
});
afterAll(async () => client.close());

const text = (r: unknown) => ((r as { content: { text: string }[] }).content[0].text);

describe("MCP server", () => {
  it("lists the tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "audit_datastore", "audit_remote", "audit_scripts", "check_result", "check_run", "discovery_luau", "generate_attacks",
      "get_security_module", "inventory_luau", "plan_audit", "prove_fix", "replay_attacks", "scan_backdoors", "scan_client_trust", "scan_exposure",
      "secure_remote_template", "suggest_fix", "write_report", "zero_trust_rules",
    ]);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  });

  it("audit_remote returns findings", async () => {
    const r = await client.callTool({ name: "audit_remote", arguments: { remote_name: "AddCoins", handler_code: "R.AddCoins.OnServerEvent:Connect(function(p, n) p.leaderstats.Coins.Value += n end)" } });
    const body = JSON.parse(text(r));
    expect(body.findings[0]).toMatchObject({ rule: "TRUSTED_CLIENT_VALUE", severity: "critical", category: expect.any(String), path: "AddCoins" });
    expect(body.findings[0].id).toMatch(/^RG-TRUSTED_CLIENT_VALUE-[0-9a-f]{6}$/);
    expect(body.findings[0].exploit_scenario.length).toBeGreaterThan(10);
    expect(body.findings[0].fix_instructions.length).toBeGreaterThan(10);
    const compact = JSON.parse(text(await client.callTool({ name: "audit_remote", arguments: { remote_name: "AddCoins", compact: true, handler_code: "R.AddCoins.OnServerEvent:Connect(function(p, n) p.leaderstats.Coins.Value += n end)" } })));
    expect(compact.findings[0].evidence).toBeUndefined();
  });

  it("audit_scripts runs every check and honours min_severity/limit", async () => {
    const scripts = [
      { path: "ServerScriptService.Shop", class: "Script", source: "game.ReplicatedStorage.Buy.OnServerEvent:Connect(function(p, price) p.leaderstats.Coins.Value -= price end)" },
      { path: "ReplicatedStorage.Config", class: "ModuleScript", source: 'return { hook = "https://discord.com/api/webhooks/123456789012345678/REMOTEGUARD-FAKE-TOKEN-for-tests-only-0000" }' },
      { path: "Workspace.Tree.Leaves.Script", class: "Script", source: "require(1234567890)" },
    ];
    const all = JSON.parse(text(await client.callTool({ name: "audit_scripts", arguments: { scripts } })));
    const rules = all.findings.map((f: { rule: string }) => f.rule);
    expect(rules).toEqual(expect.arrayContaining(["EXPOSED_WEBHOOK", "BACKDOOR_REQUIRE_ASSET_ID"]));
    expect(all.handlers.length).toBe(1);
    const lim = JSON.parse(text(await client.callTool({ name: "audit_scripts", arguments: { inventory_json: JSON.stringify({ scripts }), min_severity: "critical", limit: 1 } })));
    expect(lim.findings).toHaveLength(1);
    expect(lim.findings[0].severity).toBe("critical");
    const bad = await client.callTool({ name: "audit_scripts", arguments: {} });
    expect(bad.isError).toBe(true);
  });

  it("suggest_fix returns a patch and never claims to write", async () => {
    const r = JSON.parse(text(await client.callTool({ name: "suggest_fix", arguments: { remote_name: "AddCoins", handler_code: "R.AddCoins.OnServerEvent:Connect(function(p, n) p.leaderstats.Coins.Value += n end)" } })));
    expect(r.changed).toBe(true);
    expect(r.diff).toContain("@@");
    expect(r.remaining.high_or_critical).toEqual([]);
  });

  it("serves modules, rules and plans as tools, resources and prompts", async () => {
    const mod = text(await client.callTool({ name: "get_security_module", arguments: { name: "RateLimiter" } }));
    expect(mod).toContain("RateLimiter.new");
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri).sort()).toEqual([
      "remoteguard://modules/MovementGuard.luau", "remoteguard://modules/RateLimiter.luau", "remoteguard://modules/RemoteValidator.luau", "remoteguard://modules/SafeDataStore.luau", "remoteguard://modules/SafeText.luau", "remoteguard://rules/zero-trust",
    ]);
    const rules = await client.readResource({ uri: "remoteguard://rules/zero-trust" });
    expect((rules.contents[0] as { text: string }).text).toContain("zero-trust");
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(["audit-recent-changes", "full-security-audit", "remoteguard-audit"]);
    const p = await client.getPrompt({ name: "full-security-audit", arguments: {} });
    const pt = (p.messages[0].content as { text: string }).text;
    expect(pt).toMatch(/CRITICAL/);
    const recent = await client.getPrompt({ name: "audit-recent-changes", arguments: {} });
    expect((recent.messages[0].content as { text: string }).text).toContain("git");
    const plan = JSON.parse(text(await client.callTool({ name: "plan_audit", arguments: { mode: "fix" } })));
    expect(plan.steps.join("\n")).toContain("suggest_fix");
    expect(text(await client.callTool({ name: "inventory_luau", arguments: {} }))).toContain("IsStudio");
  });

  it("rejects invalid input via Zod", async () => {
    const r = await client.callTool({ name: "audit_remote", arguments: { remote_name: "", handler_code: 5 } });
    expect(r.isError).toBe(true);
  });

  it("runs generate -> check_run -> write_report", async () => {
    const g = JSON.parse(text(await client.callTool({ name: "generate_attacks", arguments: { remote_name: "AddCoins", handler_code: "R.AddCoins.OnServerEvent:Connect(function(p, n) p.leaderstats.Coins.Value += n end)", remote_path: "ReplicatedStorage.AddCoins" } })));
    expect(g.client_attack_luau).toContain("FireServer");
    const nanId = g.attacks.find((a: { category: string }) => a.category === "nan").id;
    const results = {
      remote: "ReplicatedStorage.AddCoins",
      attacks: [{ id: nanId, category: "nan", expect: "no_change", targets: "MISSING_NUMERIC_VALIDATION", description: "n: NaN", sent: 1, received: 1, before: { "player.leaderstats.Coins": 1 }, after: { "player.leaderstats.Coins": "NaN" } }],
    };
    const run = JSON.parse(text(await client.callTool({ name: "check_run", arguments: { results_json: JSON.stringify(results), attacks: g.attacks } })));
    expect(run.vulnerable).toBe(1);
    expect(run.findings[0].attack.client_luau).toContain("0/0");
    const md = text(await client.callTool({ name: "write_report", arguments: { findings: run.findings } }));
    expect(md).toContain("Playtest confirmed");
  });

  it("check_run reports bad JSON as a tool error", async () => {
    const r = await client.callTool({ name: "check_run", arguments: { results_json: "{nope" } });
    expect(r.isError).toBe(true);
  });

  it("check_result works on a single attack", async () => {
    const r = JSON.parse(text(await client.callTool({ name: "check_result", arguments: { before: { "victim.exists": true }, after: { "victim.exists": false }, attack: { id: "x", expect: "no_change" } } })));
    expect(r.severity).toBe("critical");
  });
});
