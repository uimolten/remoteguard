import { describe, expect, it } from "vitest";
import { generateAttacks } from "../src/attacks/generate.js";
import { lex, matchBlockEnd } from "../src/luau/lex.js";

const BUY = `Remotes.BuyItem.OnServerEvent:Connect(function(player, itemName, price)
	local coins = player.leaderstats.Coins
	if coins.Value >= price then coins.Value -= price end
	local tool = game.ServerStorage.Items:FindFirstChild(itemName)
end)`;

/** Every `function`/`do`/`if`/`repeat` in a generated script closes before EOF. */
function balanced(src: string): boolean {
  const { masked } = lex(`do\n${src}\nend`);
  return matchBlockEnd(masked, 0) === masked.length;
}

describe("generate_attacks", () => {
  const g = generateAttacks("BuyItem", BUY, { remote_path: "ReplicatedStorage.Remotes.BuyItem", baseline_args: [`"Sword"`, "50"] });

  it("infers argument kinds", () => {
    expect(g.inferred_params).toEqual([
      { name: "itemName", kind: "string" },
      { name: "price", kind: "number" },
    ]);
    expect(g.remote_kind).toBe("RemoteEvent");
  });

  it("covers the required attack families", () => {
    const cats = new Set(g.attacks.map((a) => a.category));
    for (const c of ["baseline", "wrong_type", "nil", "nan", "infinity", "negative", "huge_number", "long_string", "spam_burst", "other_players_instance"]) {
      expect(cats, c).toContain(c);
    }
    const nan = g.attacks.find((a) => a.category === "nan" && a.param_index === 2)!;
    expect(nan.args).toEqual([`"Sword"`, "0/0"]);
    expect(nan.fire_luau).toBe(`game:GetService("ReplicatedStorage").Remotes.BuyItem:FireServer("Sword", 0/0)`);
    const burst = g.attacks.at(-1)!;
    expect(burst).toMatchObject({ category: "spam_burst", count: 40, expect: "bounded" });
  });

  it("emits guarded, balanced Luau for client, server, collect and cleanup", () => {
    for (const s of [g.client_attack_luau, g.server_probe_luau, g.collect_luau, g.cleanup_luau]) {
      expect(s).toContain("RunService:IsStudio()");
      expect(s).toContain("RunService:IsRunning()");
      expect(balanced(s)).toBe(true);
    }
    expect(g.client_attack_luau).toContain(`{ "A01_baseline", 1, false, 1, 2, "baseline"`);
    expect(g.client_attack_luau).toContain("FireServer");
    expect(g.server_probe_luau).toContain("__RemoteGuardVictim");
    expect(g.server_probe_luau).toContain("leaderstats");
    expect(g.collect_luau).toContain("__RemoteGuardResults");
  });

  it("uses InvokeServer for RemoteFunctions", () => {
    const f = generateAttacks("GetReward", `R.GetReward.OnServerInvoke = function(player, mult) return mult end`);
    expect(f.remote_kind).toBe("RemoteFunction");
    expect(f.client_attack_luau).toContain("InvokeServer");
  });

  it("targets instances with the decoy other player", () => {
    const d = generateAttacks("DeleteBlock", `R.DeleteBlock.OnServerEvent:Connect(function(player, block) block:Destroy() end)`);
    expect(d.inferred_params[0].kind).toBe("instance");
    expect(d.attacks.some((a) => a.category === "core_instance" && a.args[0] === `game:GetService("ReplicatedStorage")`)).toBe(true);
  });

  it("escapes strings safely", () => {
    const s = generateAttacks(`Evil"Name`, "", { remote_path: `ReplicatedStorage.Evil"Name` });
    expect(s.server_probe_luau).toContain(`path = "ReplicatedStorage.Evil\\"Name"`);
  });
});

describe("server probe", () => {
  it("takes the after-snapshot on 'end' without yielding (regression: next 'begin' reset hook erased changes)", () => {
    const g = generateAttacks("X", "");
    const p = g.server_probe_luau;
    const end = p.indexOf(`op == "end"`);
    const body = p.slice(end, p.indexOf("table.insert(results", end));
    expect(body).toContain("local rec = current");
    expect(body).toContain("snapshot(plr)");
    expect(body).not.toMatch(/task\.wait/);
  });
});

describe("probe encoding", () => {
  it("escapes invalid UTF-8 before JSONEncode and never lets an encode error kill the probe", () => {
    const g = generateAttacks("X", "");
    expect(g.server_probe_luau).toContain("utf8.len(out) == nil");
    expect(g.server_probe_luau).toContain("pcall(HttpService.JSONEncode");
  });
});
