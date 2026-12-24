import { describe, expect, it } from "vitest";
import { auditRemote } from "../src/audit/audit.js";

const rules = (code: string, name = "R") => auditRemote(code, name).findings.map((f) => `${f.rule}:${f.severity}`);
const wrap = (params: string, body: string) =>
  `R.OnServerEvent:Connect(function(${params})\n${body}\nend)`;
const LIMIT = `if last[player] and os.clock() - last[player] < 1 then return end last[player] = os.clock()`;

describe("audit_remote", () => {
  it("flags a client-sent price as critical", () => {
    const r = rules(wrap("player, price", `${LIMIT}\nplayer.leaderstats.Coins.Value -= price`));
    expect(r).toContain("TRUSTED_CLIENT_VALUE:critical");
    expect(r).toContain("MISSING_TYPE_CHECK:high");
  });

  it("downgrades a fully validated client amount to low", () => {
    const r = rules(wrap("player, amount", `${LIMIT}
if typeof(amount) ~= "number" or amount ~= amount then return end
if amount < 1 or amount > 100 then return end
if player.leaderstats.Coins.Value < amount then return end
player.leaderstats.Coins.Value -= amount`));
    expect(r).toEqual(["TRUSTED_CLIENT_VALUE:low"]);
  });

  it("explains that NaN bypasses range-only checks", () => {
    const res = auditRemote(wrap("player, amount", `${LIMIT}
if typeof(amount) ~= "number" then return end
if amount < 1 or amount > 100 then return end
player.leaderstats.Coins.Value += amount`), "R");
    const f = res.findings.find((x) => x.rule === "TRUSTED_CLIENT_VALUE");
    expect(f?.severity).toBe("high");
    expect(f?.detail).toMatch(/NaN/);
  });

  it("flags an upper bound without a lower bound (negative amounts)", () => {
    const r = rules(wrap("player, amount", `${LIMIT}\nif typeof(amount) ~= "number" then return end\nif amount > player.Bank.Value then return end\nplayer.leaderstats.Coins.Value += amount`));
    expect(r).toContain("TRUSTED_CLIENT_VALUE:critical");
  });

  it("treats type annotations as no validation", () => {
    const res = auditRemote(wrap("player: Player, gems: number", `${LIMIT}\nplayer.leaderstats.Gems.Value += gems`), "R");
    const f = res.findings.find((x) => x.rule === "MISSING_TYPE_CHECK");
    expect(f?.detail).toMatch(/annotation/);
  });

  it("flags destructive use of client instances, unless ownership is checked", () => {
    expect(rules(wrap("player, part", `${LIMIT}\nif part:IsA("BasePart") then part:Destroy() end`))).toContain("CLIENT_INSTANCE_TRUST:critical");
    expect(rules(wrap("player, part", `${LIMIT}
if typeof(part) ~= "Instance" or not part:IsA("BasePart") then return end
if part:GetAttribute("OwnerUserId") ~= player.UserId then return end
part:Destroy()`)).filter((r) => r.startsWith("CLIENT_INSTANCE_TRUST"))).toEqual([]);
  });

  it("flags missing rate limits, and accepts os.clock limiters", () => {
    expect(rules(wrap("player", "player.leaderstats.Coins.Value += 1"))).toContain("NO_RATE_LIMIT:high");
    expect(rules(wrap("player", `${LIMIT}\nif player:GetAttribute("InRound") then player.leaderstats.Coins.Value += 1 end`))).toEqual([]);
  });

  it("finds a limiter defined in a helper function", () => {
    const code = `local last = {} local function allow(p) local now = os.clock() if now - (last[p] or 0) < 1 then return false end last[p] = now return true end
R.OnServerEvent:Connect(function(player) if not allow(player) then return end print("x") end)`;
    expect(rules(code).filter((r) => r.startsWith("NO_RATE_LIMIT"))).toEqual([]);
  });

  it("does not count a stored timestamp as a rate limit", () => {
    const code = `R.OnServerEvent:Connect(function(player) \ndata[player].seenAt = os.time()\ndata[player].Coins += 5\nend)`;
    expect(rules(code)).toContain("NO_RATE_LIMIT:high");
  });

  it("flags subtraction without a balance check", () => {
    expect(rules(wrap("player", `${LIMIT}\nplayer.leaderstats.Coins.Value -= 100`))).toContain("MISSING_AFFORDABILITY_CHECK:high");
  });

  it("flags loadstring of client data", () => {
    expect(rules(wrap("player, src", "loadstring(src)()"))[0]).toBe("CODE_EXECUTION:critical");
  });

  it("flags a handler that forgot the player parameter", () => {
    expect(rules(wrap("amount", `${LIMIT.replace(/player/g, "amount")}\nprint(amount)`))).toContain("MISSING_PLAYER_PARAM:medium");
  });

  it("does not count validation that only appears in comments", () => {
    const r = rules(wrap("player, amount", `${LIMIT}\n-- if typeof(amount) ~= "number" or amount ~= amount then return end\nplayer.leaderstats.Coins.Value += amount`));
    expect(r).toContain("TRUSTED_CLIENT_VALUE:critical");
    expect(r).toContain("MISSING_TYPE_CHECK:high");
  });

  it("treats server-side price lookups as safe", () => {
    const r = rules(wrap("player, itemId", `${LIMIT}
if typeof(itemId) ~= "string" then return end
local price = PRICES[itemId]
if not price or player.leaderstats.Coins.Value < price then return end
player.leaderstats.Coins.Value -= price`));
    expect(r).toEqual([]);
  });

  it("summarises by severity", () => {
    const res = auditRemote(wrap("player, price", "player.leaderstats.Coins.Value -= price"), "R");
    expect(res.summary.critical).toBeGreaterThan(0);
    expect(res.findings[0].severity).toBe("critical");
  });
});
