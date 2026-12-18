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
  writeFileSync(file, `${prelude}\n${wrap("RemoteValidator")}${wrap("RateLimiter")}${wrap("SafeDataStore")}\n${body}\nfinish()\n`);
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
});
