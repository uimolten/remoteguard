import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateAttacks } from "../src/attacks/generate.js";
import { loadFixtures } from "../eval/fixtures.js";
import { moduleSource } from "../src/modules.js";

/**
 * Runs the Luau security modules in the standalone Luau CLI (https://github.com/luau-lang/luau)
 * against every invalid-input payload the eval generates. Set LUAU_BIN, or put `luau` on PATH.
 * Skipped when no Luau binary is available.
 */
function findLuau(): string | undefined {
  if (process.env.LUAU_BIN) return process.env.LUAU_BIN;
  const r = spawnSync("sh", ["-c", "command -v luau"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : undefined;
}
const luau = findLuau();

const wrap = (name: string) =>
  `local ${name} = (function()\n${moduleSource(name).replace(/^--!strict\n/, "").replace(/^export type/gm, "type")}\nend)()\n`;

const VALIDATE: Record<string, (x: string) => string> = {
  number: (x) => `RemoteValidator.number(${x}, 1, 100, true)`,
  unknown: (x) => `RemoteValidator.number(${x}, 1, 100, true)`,
  vector: (x) => `RemoteValidator.unitVector(${x})`,
  cframe: (x) => `(RemoteValidator.cframe(${x}) and ((${x}).Position - attacker.Character.HumanoidRootPart.Position).Magnitude <= 100)`,
  string: (x) => `RemoteValidator.oneOf(${x}, ALLOWED_IDS)`,
  table: (x) => `RemoteValidator.array(${x}, 50)`,
  instance: (x) => `RemoteValidator.ownedBy(${x}, attacker)`,
  boolean: (x) => `RemoteValidator.boolean(${x})`,
};

function runLuau(body: string): { passed: number; failed: number; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "rg-luau-"));
  const file = join(dir, "test.luau");
  const prelude = readFileSync(new URL("./luau/prelude.luau", import.meta.url), "utf8");
  writeFileSync(file, `${prelude}\n${wrap("RemoteValidator")}${wrap("RateLimiter")}${wrap("SafeDataStore")}${wrap("SafeText")}${wrap("MovementGuard")}\n${body}\nfinish()\n`);
  const r = spawnSync(luau!, [file], { encoding: "utf8" });
  const out = `${r.stdout}${r.stderr}`;
  const m = /RESULT (\d+) passed (\d+) failed/.exec(out);
  if (!m) throw new Error(`Luau run did not finish:\n${out}`);
  return { passed: Number(m[1]), failed: Number(m[2]), out };
}

describe.skipIf(!luau)("Luau security modules (run in the Luau CLI)", () => {
  it("RemoteValidator rejects every invalid-input attack the eval generates", () => {
    const lines: string[] = ["local ALLOWED_IDS = { Sword = true, test = true, Gem = true }"];
    let n = 0;
    for (const fx of loadFixtures().filter((f) => f.group === "vulnerable" && f.kind !== "Receipt")) {
      const g = generateAttacks(fx.remote, fx.code);
      for (const a of g.attacks) {
        if (a.expect !== "no_change" || a.param_index < 1) continue;
        const kind = g.inferred_params[a.param_index - 1]?.kind ?? "unknown";
        const expr = a.args[a.param_index - 1];
        const label = `${fx.file} ${a.id} (${kind}) ${expr.slice(0, 40)}`.replace(/"/g, "'");
        lines.push(`do local ok, accepted = pcall(function() local x = ${expr} return ${VALIDATE[kind](expr)} end) check("${label}", ok and not accepted) end`);
        n++;
      }
    }
    // and valid values still pass
    lines.push(
      `check("valid number", RemoteValidator.number(5, 1, 100, true))`,
      `check("valid unit vector", RemoteValidator.unitVector(Vector3.new(0, 0, -1)))`,
      `check("valid cframe", RemoteValidator.cframe(CFrame.new(0, 5, 0)))`,
      `check("valid id", RemoteValidator.oneOf("Sword", ALLOWED_IDS))`,
      `check("valid array", RemoteValidator.array({ "Gem", "Sword" }, 50))`,
      `check("owned part", RemoteValidator.ownedBy(myPart, attacker))`,
      `check("near own part", RemoteValidator.near(myPart, attacker, 10))`,
      `check("far decoy", not RemoteValidator.near(workspace:FindFirstChild("__RemoteGuardVictim"), attacker, 10))`,
      `check("valid boolean", RemoteValidator.boolean(false))`,
      `check("string length", RemoteValidator.string("hello", 10) and not RemoteValidator.string(string.rep("A", 100000), 50))`,
      `check("unique", #RemoteValidator.unique({ "Gem", "Gem", "Ore" }) == 2)`,
      `check("can target nearby NPC by a part", RemoteValidator.canTarget(npcArm, attacker, 15))`,
      `check("cannot target self", not RemoteValidator.canTarget(attacker.Character, attacker, 15))`,
      `check("cannot target far decoy", not RemoteValidator.canTarget(workspace:FindFirstChild("__RemoteGuardVictim"), attacker, 15))`,
      `do local r = RemoteValidator.record({ music = true, volume = 0/0, evil = { 1 } }, { music = "boolean", volume = "number", evil = "string" }) check("record keeps only schema keys", r.music == true and r.volume == nil and r.evil == nil) end`,
      `check("record rejects non-table", RemoteValidator.record("x", { a = "string" }) == nil)`,
    );
    expect(n).toBeGreaterThan(300);
    const r = runLuau(lines.join("\n"));
    expect(r.out.split("\n").filter((l) => l.startsWith("FAIL"))).toEqual([]);
    expect(r.failed).toBe(0);
    expect(r.passed).toBe(n + 16);
  });

  it("RateLimiter drops a 40-call burst down to the bucket size and never punishes the player", () => {
    const r = runLuau(`
local limit = RateLimiter.new(2, 4)
local allowed = 0
for _ = 1, 40 do if limit:allow(attacker) then allowed += 1 end end
check("burst capped at 4", allowed == 4)
advanceClock(1)
local later = 0
for _ = 1, 40 do if limit:allow(attacker) then later += 1 end end
check("refills 2 per second", later == 2)
check("player still in game", attacker.Parent ~= nil)
advanceClock(10)
check("bucket caps at burst after idle", limit:allow(attacker) and limit:allow(attacker) and limit:allow(attacker) and limit:allow(attacker) and not limit:allow(attacker))
local other = newInstance("Player", "Other", game:GetService("Players"), { UserId = 3 })
check("buckets are per player", limit:allow(other))
`);
    expect(r.out).not.toMatch(/FAIL/);
    expect(r.passed).toBe(5);
  });

  it("SafeDataStore retries UpdateAsync, never calls SetAsync, and saves on BindToClose", () => {
    const r = runLuau(`
currentStore = mockStore(2)
local store = SafeDataStore.new("PlayerData", 3)
local ok, value = store:update("player_1", function(old) old = old or { Coins = 0 } old.Coins += 10 return old end)
check("succeeds after two failures", ok and value.Coins == 10)
local usedSet = false
for _, c in currentStore.calls do if c == "SetAsync" then usedSet = true end end
check("never SetAsync", not usedSet)
currentStore = mockStore(5)
local failing = SafeDataStore.new("PlayerData", 3)
local ok2 = failing:update("player_1", function(old) return old end)
check("reports failure after retries", ok2 == false and #currentStore.calls == 3)
local saved = false
SafeDataStore.bindToClose(function() saved = true end)
game._closing()
check("BindToClose saves", saved)
`);
    expect(r.out).not.toMatch(/FAIL/);
    expect(r.passed).toBe(4);
  });

  it("SafeText filters text for broadcast and never returns raw text when it can't", () => {
    const r = runLuau(`
check("filters", SafeText.forBroadcast("hello badword", attacker) == "hello #######")
check("accepts a UserId", SafeText.forBroadcast("hi", 1) == "hi")
check("rejects non-strings", SafeText.forBroadcast({}, attacker) == nil and SafeText.forBroadcast(5, attacker) == nil and SafeText.forBroadcast(nil, attacker) == nil)
check("rejects empty", SafeText.forBroadcast("", attacker) == nil)
check("rejects too long", SafeText.forBroadcast(string.rep("a", 21), attacker, 20) == nil and SafeText.forBroadcast(string.rep("a", 201), attacker) == nil)
check("rejects invalid UTF-8", SafeText.forBroadcast("bad \\255 bytes", attacker) == nil)
textServiceDown = true
check("returns nil when TextService fails", SafeText.forBroadcast("hello", attacker) == nil)
textServiceDown = false
check("forUser filters", SafeText.forUser("badword", attacker, attacker) == "#######")
`);
    expect(r.out).not.toMatch(/FAIL/);
    expect(r.passed).toBe(8);
  });

  it("MovementGuard sets back speed, fly, teleport and noclip, and allows legit movement", () => {
    const r = runLuau(`
local root = attacker.Character.HumanoidRootPart
local hum = attacker.Character.Humanoid
hum.WalkSpeed = 16 hum.Health = 100 hum.Sit = false
root.AssemblyLinearVelocity = Vector3.zero
local function moveTo(x, y, z) root.Position = Vector3.new(x, y, z) root.CFrame = CFrame.new(x, y, z) end
local function settle() root.Position = root.CFrame.Position end
local t = 0
local function step(dt) t += dt return MovementGuard.step(attacker, t) end
moveTo(0, 5, 0)
check("first step only records", step(0.25) == nil)
moveTo(4, 5, 0)
check("walking (16 studs/s) is fine", step(0.25) == nil)
moveTo(60, 5, 0)
check("speed / teleport is set back", step(0.25) == "speed")
settle()
check("set back to the last good position", root.Position.X == 4)
moveTo(4, 40, 0)
check("flying up is set back", step(0.25) == "fly")
settle()
moveTo(4, -80, 0)
check("falling is never flagged", step(0.25) == nil)
moveTo(4, 5, 0) MovementGuard.allowTeleport(attacker) t = os.clock()
-- wall from x=6 to x=7
local wall = newInstance("Part", "Wall", workspace, { Anchored = true, CanCollide = true, Size = Vector3.new(1, 10, 10), CollisionGroup = "Default" })
root.CollisionGroup = "Default"
walls = { { part = wall, minX = 6, maxX = 7 } }
step(0) t += 2
moveTo(5, 5, 0) step(0.25)
moveTo(8, 5, 0)
check("walking through a wall is set back", step(0.25) == "noclip")
settle()
check("noclip setback stays on the near side", root.Position.X == 5)
moveTo(6.5, 5, 0)
check("a check that lands inside the wall waits", step(0.25) == nil)
moveTo(6.8, 5, 0)
step(0.25)
moveTo(9, 5, 0)
check("walking through slowly is set back on the way out", step(0.25) == "noclip")
settle()
check("and lands on the near side", root.Position.X == 5)
moveTo(6.5, 5, 0) step(0.25)
moveTo(5, 5, 0)
check("coming back out the same side is fine", step(0.25) == nil)
local second = newInstance("Part", "Plaster", workspace, { Anchored = true, CanCollide = true, Size = Vector3.new(1, 10, 10), CollisionGroup = "Default" })
walls = { { part = wall, minX = 6, maxX = 7 }, { part = second, minX = 7, maxX = 8 } }
moveTo(9, 5, 0)
check("a wall made of two layers is set back", step(0.25) == "noclip")
settle()
walls = { { part = wall, minX = 6, maxX = 6.2 } }
moveTo(8, 5, 0)
check("clipping a corner is fine", step(0.25) == nil)
walls = {} moveTo(5, 5, 0) step(0.25)
local door = newInstance("Part", "VIPDoor", workspace, { Anchored = true, CanCollide = true, Size = Vector3.new(1, 10, 10), CollisionGroup = "VIPDoor" })
walls = { { part = door, minX = 6, maxX = 7 } }
root.CollisionGroup = "VIP"
moveTo(8, 5, 0)
check("a collision group allowed through the door passes", step(0.25) == nil)
root.CollisionGroup = "Default"
moveTo(5, 5, 0)
check("a non-VIP going back through the door is set back", step(0.25) == "noclip")
settle()
walls = {}
moveTo(100, 5, 0) MovementGuard.allowTeleport(attacker, 1) t = os.clock()
check("server teleports are allowed with allowTeleport", step(0.1) == nil)
hum.Sit = true moveTo(400, 5, 0)
check("seated players (vehicles) are skipped", step(0.25) == nil)
hum.Sit = false
`);
    expect(r.out).not.toMatch(/FAIL/);
    expect(r.passed).toBe(18);
  });
});
