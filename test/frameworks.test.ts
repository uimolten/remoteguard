import { describe, expect, it } from "vitest";
import { extractHandlers, resolveRemotePath } from "../src/luau/handlers.js";
import { auditRemote, auditSource } from "../src/audit/audit.js";

const rules = (code: string, name = "R") => auditRemote(code, name).findings.map((f) => f.rule);

describe("handler extraction for real-world patterns", () => {
  it("finds Knit client methods with the player as first param", () => {
    const { handlers } = extractHandlers(`function Svc.Client:Buy(player, n) player.leaderstats.Coins.Value += n end`);
    expect(handlers[0]).toMatchObject({ kind: "Function", via: "knit", remoteExpr: "Svc.Client.Buy" });
    expect(handlers[0].params.map((p) => p.name)).toEqual(["player", "n"]);
  });

  it("finds string-named wrapper handlers", () => {
    const { handlers } = extractHandlers(`Net:On("Drop", function(player, item) item:Destroy() end)`);
    expect(handlers[0]).toMatchObject({ kind: "Event", via: "wrapper", remoteExpr: "Drop" });
  });

  it("ignores wrapper-looking calls whose first param is not a player", () => {
    const { handlers } = extractHandlers(`CAS:Bind("Jump", function(actionName, state) end)`, { noFallback: true });
    expect(handlers).toHaveLength(0);
  });

  it("reorders ByteNet listen(data, player)", () => {
    const { handlers } = extractHandlers(`packets.score.listen(function(score, player) player.leaderstats.Points.Value = score end)`);
    expect(handlers[0]).toMatchObject({ via: "bytenet", reordered: true });
    expect(handlers[0].params.map((p) => p.name)).toEqual(["player", "score"]);
    expect(rules(`packets.score.listen(function(score, player) player.leaderstats.Points.Value = score end)`, "score")).toContain("TRUSTED_CLIENT_VALUE");
  });

  it("follows a forwarding wrapper into a module method", () => {
    const code = `
local Shop = {}
function Shop:onBuy(player, id, qty) player.leaderstats.Coins.Value -= qty end
R.Buy.OnServerEvent:Connect(function(player, id, qty) Shop:onBuy(player, id, qty) end)`;
    const { handlers } = extractHandlers(code);
    expect(handlers[0].params.map((p) => p.name)).toEqual(["player", "id", "qty"]);
    expect(handlers[0].body).toContain("Coins.Value -= qty");
  });

  it("resolves a handler defined in another ModuleScript file", () => {
    const script = `local H = require(script.Parent.Handlers)\nRemotes.Sell.OnServerEvent:Connect(H.Sell)`;
    const mod = { file: "src/server/Handlers.luau", code: `local M = {}\nfunction M.Sell(player, amount)\n\tplayer.leaderstats.Coins.Value += amount\nend\nreturn M` };
    const res = auditSource(script, "src/server/main.server.luau", [mod]);
    expect(res.handlers[0]).toMatchObject({ remote: "Sell", file: "src/server/Handlers.luau" });
    expect(res.findings.find((f) => f.rule === "TRUSTED_CLIENT_VALUE")).toMatchObject({ file: "src/server/Handlers.luau", line: 3 });
  });

  it("does not look up bare local names in other files", () => {
    const res = auditSource(`Remotes.Sell.OnServerEvent:Connect(onSell)`, "a.luau", [{ file: "b.luau", code: "local function onSell(player, n) end" }]);
    expect(res.handlers).toHaveLength(0);
  });

  it("handles UnreliableRemoteEvent like a RemoteEvent", () => {
    const r = rules(`local E = RS.Aim :: UnreliableRemoteEvent\nE.OnServerEvent:Connect(function(player, dir) player.Character.HumanoidRootPart.CFrame = CFrame.lookAt(Vector3.zero, dir) end)`, "Aim");
    expect(r).toContain("MISSING_NUMERIC_VALIDATION");
  });

  it("resolves a remote's path through local definitions", () => {
    const clean = `local RS = game:GetService("ReplicatedStorage")\nlocal Remotes = RS:WaitForChild("Remotes")`;
    expect(resolveRemotePath(clean, "Remotes.BuyItem")).toBe("ReplicatedStorage.Remotes.BuyItem");
    expect(resolveRemotePath(clean, "Unknown.BuyItem")).toBeUndefined();
  });
});

describe("economy checks", () => {
  it("flags ProcessReceipt that never checks ProductId or saves", () => {
    const code = `MarketplaceService.ProcessReceipt = function(info)
local player = Players:GetPlayerByUserId(info.PlayerId)
player.leaderstats.Coins.Value += 100
return Enum.ProductPurchaseDecision.PurchaseGranted
end`;
    const r = rules(code, "ProcessReceipt");
    expect(r).toEqual(expect.arrayContaining(["RECEIPT_NO_PRODUCT_CHECK", "RECEIPT_GRANTED_BEFORE_SAVE", "RECEIPT_NO_PURCHASE_ID_CHECK"]));
    expect(r).not.toContain("RECEIPT_PLAYER_NOT_VERIFIED");
  });

  it("flags a client-chosen DataStore key as critical", () => {
    const res = auditRemote(`R.OnServerEvent:Connect(function(player, id) store:RemoveAsync("s_" .. id) end)`, "R");
    expect(res.findings.find((f) => f.rule === "CLIENT_DATASTORE_WRITE")?.severity).toBe("critical");
  });

  it("flags saving a client value to a DataStore", () => {
    expect(rules(`R.OnServerEvent:Connect(function(player, coins) store:SetAsync("c_" .. player.UserId, coins) end)`)).toContain("CLIENT_DATASTORE_WRITE");
  });

  it("adds a plain-language impact to every finding", () => {
    const res = auditRemote(`R.OnServerEvent:Connect(function(player, n) player.leaderstats.Coins.Value += n end)`, "R");
    expect(res.findings.every((f) => typeof f.impact === "string" && f.impact.length > 20)).toBe(true);
    expect(res.findings[0].impact).toMatch(/unlimited coins/);
  });
});

describe("regressions", () => {
  it("a comparison (~=, <=, >=) is not an assignment into a stat", async () => {
    const { auditRemote } = await import("../src/audit/audit.js");
    const code = 'R.Collect.OnServerEvent:Connect(function(player, coin)\n  if typeof(coin) ~= "Instance" or not coin:IsDescendantOf(workspace.Coins) then return end\n  coin:Destroy()\n  player.leaderstats.Coins.Value += 1\nend)';
    expect(auditRemote(code, "Collect").findings.map((f) => f.rule)).not.toContain("TRUSTED_CLIENT_VALUE");
  });
  it("a read-only RemoteFunction gets at most a low rate-limit note", async () => {
    const { auditRemote } = await import("../src/audit/audit.js");
    const code = 'R.Get.OnServerInvoke = function(player)\n  local list = {}\n  for _, i in player.Inventory:GetChildren() do table.insert(list, i.Name) end\n  return list\nend';
    const f = auditRemote(code, "Get").findings.find((x) => x.rule === "NO_RATE_LIMIT");
    expect(f?.severity ?? "low").toBe("low");
  });
});
