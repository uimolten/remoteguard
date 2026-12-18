import { describe, expect, it } from "vitest";
import { lex, matchBlockEnd } from "../src/luau/lex.js";
import { extractHandlers, selectHandlers } from "../src/luau/handlers.js";

describe("lex", () => {
  it("removes comments but keeps line numbers", () => {
    const src = `local a = 1 -- typeof(a) == "number"\n--[[ multi\nline ]]\nlocal b = "--not a comment"`;
    const { clean, masked } = lex(src);
    expect(clean.split("\n")).toHaveLength(src.split("\n").length);
    expect(clean).not.toContain("typeof");
    expect(clean).toContain('"--not a comment"');
    expect(masked).not.toContain("not a comment");
  });

  it("matches blocks without being fooled by strings", () => {
    const src = `function f() if x then print("end") end for i = 1, 2 do end end tail`;
    const { masked } = lex(src);
    expect(src.slice(0, matchBlockEnd(masked, 0))).toBe(src.replace(" tail", ""));
  });
});

describe("extractHandlers", () => {
  it("finds inline, named and invoke handlers", () => {
    const src = `
local R = game.ReplicatedStorage.Remotes
local function onSell(plr, name) end
R.Buy.OnServerEvent:Connect(function(player, item, price) end)
R.Sell.OnServerEvent:Connect(onSell)
R.Get.OnServerInvoke = function(player: Player, id: string) return 1 end`;
    const res = extractHandlers(src);
    expect(res.handlers.map((h) => [h.kind, h.remoteExpr, h.params.map((p) => p.name).join(",")])).toEqual([
      ["Event", "R.Buy", "player,item,price"],
      ["Event", "R.Sell", "plr,name"],
      ["Function", "R.Get", "player,id"],
    ]);
    expect(res.handlers[2].params[1].annotation).toBe("string");
    expect(selectHandlers(res, "Sell").map((h) => h.remoteExpr)).toEqual(["R.Sell"]);
    expect(selectHandlers(res, "ReplicatedStorage.Remotes.Get").map((h) => h.remoteExpr)).toEqual(["R.Get"]);
  });

  it("resolves a remote through a local variable", () => {
    const src = `local buy = Remotes:WaitForChild("BuyItem")\nlocal other = Remotes.Other\nother.OnServerEvent:Connect(function(p) end)\nbuy.OnServerEvent:Connect(function(p, x) end)`;
    expect(selectHandlers(extractHandlers(src), "BuyItem").map((h) => h.remoteExpr)).toEqual(["buy"]);
  });

  it("treats a bare function as the handler", () => {
    const res = extractHandlers(`function(player, amount) player.leaderstats.Coins.Value += amount end`);
    expect(res.handlers[0].params.map((p) => p.name)).toEqual(["player", "amount"]);
  });
});
