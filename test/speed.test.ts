import { describe, expect, it } from "vitest";
import { auditScripts } from "../src/scan/all.js";
import { isIfExpression, matchBlockEnd } from "../src/luau/lex.js";

describe("large games", () => {
  it("scans 300 scripts (about 30,000 lines) in well under a minute", () => {
    const one = (n: number) => `local Module${n} = {}
local remote = game.ReplicatedStorage.Remotes.Action${n}
${Array.from({ length: 12 }, (_, i) => `function Module${n}.step${i}(player, amount)
	local data = Module${n}.data[player]
	if not data then return end
	if amount > 10 then
		data.count = (data.count or 0) + 1
	end
end`).join("\n")}
remote.OnServerEvent:Connect(function(player, amount)
	Module${n}.step1(player, amount)
end)
return Module${n}`;
    const scripts = Array.from({ length: 300 }, (_, n) => ({ path: `ServerScriptService.Module${n}`, class: "ModuleScript", source: one(n) }));
    const t = Date.now();
    auditScripts(scripts as any);
    expect(Date.now() - t).toBeLessThan(20_000);
  }, 60_000);
});

describe("Luau if-expressions", () => {
  it("do not count as blocks", () => {
    const src = `local function a(x)\n\tlocal y = if x then 1 elseif x == 2 then 3 else if x then 4 else 5\n\treturn if y then 1 else 2\nend\nlocal z = 1`;
    expect(src.slice(0, matchBlockEnd(src, src.indexOf("function"))).endsWith("end")).toBe(true);
    const block = `if a then\n\tb()\nelse if c then d() end end`;
    expect(isIfExpression(block, block.indexOf("if c"))).toBe(false);
  });
});
