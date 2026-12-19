import { describe, expect, it } from "vitest";
import { scanClientTrust } from "../src/scan/clienttrust.js";
import { auditScripts } from "../src/scan/all.js";

const client = {
  path: "StarterGui.Shop.VipButton.LocalScript",
  class: "LocalScript",
  source: [
    'local MarketplaceService = game:GetService("MarketplaceService")',
    "local player = game.Players.LocalPlayer",
    'local GiveVipSword = game.ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("GiveVipSword")',
    "script.Parent.MouseButton1Click:Connect(function()",
    "\tif MarketplaceService:UserOwnsGamePassAsync(player.UserId, 987654321) then",
    "\t\tGiveVipSword:FireServer()",
    "\tend",
    "end)",
  ].join("\n"),
};
const serverTrusting = {
  path: "ServerScriptService.Shop",
  class: "Script",
  source: 'game.ReplicatedStorage.Remotes.GiveVipSword.OnServerEvent:Connect(function(player)\n\tgame.ServerStorage.VipSword:Clone().Parent = player.Backpack\nend)',
};
const serverChecking = {
  path: "ServerScriptService.Shop",
  class: "Script",
  source: [
    'local MarketplaceService = game:GetService("MarketplaceService")',
    "game.ReplicatedStorage.Remotes.GiveVipSword.OnServerEvent:Connect(function(player)",
    "\tlocal ok, owns = pcall(MarketplaceService.UserOwnsGamePassAsync, MarketplaceService, player.UserId, 987654321)",
    "\tif not (ok and owns) then return end",
    "\tgame.ServerStorage.VipSword:Clone().Parent = player.Backpack",
    "end)",
  ].join("\n"),
};

describe("client trust scanner", () => {
  it("reports the server handler as high when it trusts a client-side gamepass check", () => {
    const r = scanClientTrust([client, serverTrusting]);
    const f = r.findings.find((x) => x.rule === "CLIENT_SIDE_GATE")!;
    expect(f.severity).toBe("high");
    expect(f.file).toBe("ServerScriptService.Shop");
    expect(f.title).toContain("GiveVipSword");
  });

  it("is quiet when the server handler checks the gamepass too", () => {
    expect(scanClientTrust([client, serverChecking]).findings).toEqual([]);
  });

  it("is medium when the server scripts were not given", () => {
    const r = scanClientTrust([client]);
    expect(r.findings.map((f) => [f.rule, f.severity])).toEqual([["CLIENT_SIDE_GATE", "medium"]]);
    expect(r.findings[0].detail).toMatch(/not part of this scan/);
  });

  it("does not flag a client check that only shows UI", () => {
    const ui = { ...client, source: client.source.replace("GiveVipSword:FireServer()", "script.Parent.Parent.VipFrame.Visible = true") };
    expect(scanClientTrust([ui]).findings).toEqual([]);
  });

  it("lowers client anti-cheat to low when the server runs MovementGuard", () => {
    const ac = { path: "StarterPlayer.StarterCharacterScripts.AC", class: "LocalScript", source: 'local h = script.Parent:WaitForChild("Humanoid")\nif h.WalkSpeed > 16 then game.Players.LocalPlayer:Kick("no") end' };
    const mg = { path: "ServerScriptService.Anti", class: "Script", source: 'require(script.Parent.RemoteGuard.MovementGuard).start({})' };
    expect(scanClientTrust([ac]).findings[0].severity).toBe("medium");
    expect(scanClientTrust([ac, mg]).findings[0].severity).toBe("low");
  });

  it("runs as the `client` check of audit_scripts and skips server code", () => {
    const r = auditScripts([client, serverTrusting], ["client"]);
    expect(r.findings.map((f) => f.rule)).toEqual(["CLIENT_SIDE_GATE"]);
    expect(scanClientTrust([serverChecking]).findings).toEqual([]);
  });
});
