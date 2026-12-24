import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateAttacks } from "../src/attacks/generate.js";
import { MODULE_NAMES, moduleSource } from "../src/modules.js";
import { auditScripts } from "../src/scan/all.js";
import { template, TEMPLATE_KINDS } from "../src/templates.js";
import { SEVERITY_RANK } from "../src/types.js";

const luau = process.env.LUAU_BIN ?? (spawnSync("sh", ["-c", "command -v luau"], { encoding: "utf8" }).stdout?.trim() || undefined);

describe("secure remote templates", () => {
  it.each(TEMPLATE_KINDS)("%s has no findings at medium or above", (kind) => {
    const r = auditScripts([{ path: "ServerScriptService.Remote", class: "Script", source: template(kind).code }]);
    expect(r.handlers.length).toBe(1);
    expect(r.findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.medium).map((f) => f.rule)).toEqual([]);
  });

  // a real call for each template and the state it should change
  const LEGIT: Record<string, { args: string; changed: string }> = {
    buy: { args: `"Sword"`, changed: `coins.Value == 900 and attacker:GetAttribute("OwnsSword") == true` },
    sell: { args: `"Wood", 5`, changed: `coins.Value == 1010 and wood.Value == 5` },
    claim: { args: "", changed: `coins.Value == 1050` },
    equip: { args: `"Shield"`, changed: `attacker._children.Backpack._children.Shield ~= nil` },
    damage: { args: "zombie", changed: `zombieHumanoid.Health == 80` },
    teleport: { args: `"Start"`, changed: `attacker.Character.pivoted == 1` },
    player_text: { args: `"Rex"`, changed: `attacker:GetAttribute("PetName") == "[Rex]"` },
  };

  it.skipIf(!luau).each(TEMPLATE_KINDS)("%s: a normal call works, and no generated attack changes anything", (kind) => {
    const { code } = template(kind);
    const g = generateAttacks("X", code);
    const attacks = g.attacks.filter((a) => a.expect === "no_change")
      // any short text is a valid pet name: it gets filtered, not refused (covered by the SafeText tests)
      .filter((a) => !(kind === "player_text" && a.category === "weird_string" && a.args[0] !== `""`));
    const body = code.replace(/require\(ServerScriptService\.RemoteGuard\.(\w+)\)/g, "MODULES.$1");
    const src = `${readFileSync(new URL("./luau/prelude.luau", import.meta.url), "utf8")}
local clock = 1000
os = setmetatable({ clock = function() return clock end, time = function() return 1e9 end }, { __index = os })
local MODULES = {}
${MODULE_NAMES.filter((n) => n === "RemoteValidator" || n === "RateLimiter").map((n) => `MODULES.${n} = (function()\n${moduleSource(n).replace(/^--!strict\n/, "").replace(/^export type/gm, "type")}\nend)()`).join("\n")}
-- filtering is Roblox's: stands in for SafeText, which has its own tests
MODULES.SafeText = { forBroadcast = function(t, _, max) return if typeof(t) == "string" and #t <= max then "[" .. t .. "]" else nil end }
newInstance("ServerScriptService", "ServerScriptService", game)
local storage = newInstance("ServerStorage", "ServerStorage", game)
local tools = newInstance("Folder", "Tools", storage)
local shield = newInstance("Tool", "Shield", tools)
rawset(shield, "Clone", function() return setmetatable({}, { __newindex = function(_, _, parent) parent._children.Shield = shield end }) end)
local leaderstats = newInstance("Folder", "leaderstats", attacker)
local coins = newInstance("IntValue", "Coins", leaderstats, { Value = 1000 })
local wood = newInstance("IntValue", "Wood", newInstance("Folder", "Inventory", attacker), { Value = 10 })
newInstance("Backpack", "Backpack", attacker)
newInstance("Humanoid", "Humanoid", attacker.Character, { Health = 100 })
rawset(attacker.Character, "pivoted", 0)
rawset(attacker.Character, "PivotTo", function(self) self.pivoted += 1 end)
attacker:SetAttribute("OwnsShield", true)
attacker:SetAttribute("DataLoaded", true)
local zombie = workspace:FindFirstChild("Zombie")
local zombieHumanoid = zombie:FindFirstChild("Humanoid")
zombieHumanoid.Health = 100
rawset(zombieHumanoid, "TakeDamage", function(self, n) self.Health -= n end)
local victimHumanoid = workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("Humanoid")
victimHumanoid.Health = 100
rawset(victimHumanoid, "TakeDamage", function(self, n) self.Health -= n end)
local remotes = newInstance("Folder", "Remotes", game:GetService("ReplicatedStorage"))
local remote = newInstance("Remote", "R", remotes, { OnServerEvent = newInstance("Signal", "OnServerEvent") })
for _, n in { "BuyItem", "SellItem", "ClaimReward", "EquipTool", "Attack", "GoToCheckpoint", "SetPetName" } do remotes._children[n] = remote end
do
${body}
end
local function call(...)
	clock += 10
	local handler = rawget(remote, "OnServerInvoke") or remote.OnServerEvent._listeners[1]
	return pcall(handler, attacker, ...)
end
local function state()
	return table.concat({ coins.Value, wood.Value, zombieHumanoid.Health, victimHumanoid.Health, attacker.Character.pivoted, tostring(attacker:GetAttribute("OwnsSword")), tostring(attacker:GetAttribute("PetName")), tostring(attacker._children.Backpack._children.Shield ~= nil), tostring(attacker:GetAttribute("LastClaim")) }, "|")
end
local start = state()
${attacks.map((a) => `do local ok, err = call(${a.args.join(", ")}) check(${JSON.stringify(a.id)} .. " runs without an error: " .. tostring(err), ok) check(${JSON.stringify(a.id)} .. " changes nothing", state() == start) end`).join("\n")}
call(${LEGIT[kind].args})
check("a normal call works: " .. state(), ${LEGIT[kind].changed})
finish()
`;
    const file = join(mkdtempSync(join(tmpdir(), "rg-tpl-")), "t.luau");
    writeFileSync(file, src);
    const r = spawnSync(luau!, [file], { encoding: "utf8" });
    const out = r.stdout + r.stderr;
    expect(out).toMatch(/RESULT \d+ passed 0 failed/);
  });
});
