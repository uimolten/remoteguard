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
    expect(tools.map((t) => t.name).sort()).toEqual(["audit_remote", "check_result", "check_run", "discovery_luau", "generate_attacks", "write_report"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  });

  it("audit_remote returns findings", async () => {
    const r = await client.callTool({ name: "audit_remote", arguments: { remote_name: "AddCoins", handler_code: "R.AddCoins.OnServerEvent:Connect(function(p, n) p.leaderstats.Coins.Value += n end)" } });
    const body = JSON.parse(text(r));
    expect(body.findings[0]).toMatchObject({ rule: "TRUSTED_CLIENT_VALUE", severity: "critical" });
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
