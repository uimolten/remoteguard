import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadFixtures } from "../eval/fixtures.js";
import { suggestFix } from "../src/fix/fix.js";

const fixtures = loadFixtures();
const vulnerable = fixtures.filter((f) => f.group === "vulnerable");
const safe = fixtures.filter((f) => f.group === "safe");

/** Fixtures whose remaining high/critical issue needs a game-design decision; they must list it under `manual`. */
const NEEDS_HUMAN = new Set(["holdout-vulnerable/h02_kick_vote.luau", "holdout-vulnerable/h30_network_table.luau"]);

describe("suggest_fix", () => {
  for (const fx of vulnerable) {
    it(`patches ${fx.file} to no high/critical findings`, () => {
      const r = suggestFix(fx.code, { remote_name: fx.remote });
      if (NEEDS_HUMAN.has(fx.file)) {
        expect(r.remaining.high_or_critical.length).toBeGreaterThan(0);
        for (const left of r.remaining.high_or_critical) expect(r.manual.map((m) => m.rule)).toContain(left.rule);
        return;
      }
      // every finding was either patched or handed back as a manual step
      expect(r.changed || r.manual.length > 0).toBe(true);
      expect(r.remaining.high_or_critical).toEqual([]);
      if (r.changed) expect(r.diff).toContain("+++ b/");
    });
  }

  it("checks the balance before anything is given", () => {
    const code = (give: string) => `game.ReplicatedStorage.BuySword.OnServerEvent:Connect(function(plr)
\tlocal coins = plr.leaderstats.Coins
${give}
\tcoins.Value -= 50
end)`;
    const r = suggestFix(code("\tgiveSword(plr)"));
    expect(r.patched_code.indexOf("coins.Value < 50")).toBeGreaterThan(0);
    expect(r.patched_code.indexOf("coins.Value < 50")).toBeLessThan(r.patched_code.indexOf("giveSword(plr)"));
    // the price is only known after the gift: a person has to reorder it
    const late = suggestFix(code("\tgiveSword(plr)\n\tlocal price = getPrice()").replace("50", "price"));
    expect(late.manual.map((m) => m.rule)).toContain("MISSING_AFFORDABILITY_CHECK");
  });

  for (const fx of safe) {
    it(`leaves safe ${fx.file} unchanged`, () => {
      const r = suggestFix(fx.code, { remote_name: fx.remote });
      expect(r.changed).toBe(false);
      expect(r.patched_code).toBe(fx.code);
      expect(r.diff).toBe("");
    });
  }

  it("uses the security modules instead of hand-written guards", () => {
    const fx = vulnerable.find((f) => f.file.includes("v01_"))!;
    const r = suggestFix(fx.code, { remote_name: fx.remote });
    expect(r.modules_needed.sort()).toEqual(["RateLimiter", "RemoteValidator"]);
    expect(r.patched_code).toContain('require(game:GetService("ServerScriptService").RemoteGuard.RemoteValidator)');
    expect(r.patched_code).toMatch(/buyItemLimiter:allow\(player\)/);
    expect(r.patched_code).toContain("local price = PRICES[itemName]");
    expect(r.module_install).toMatch(/ServerScriptService/);
  });

  it("only patches the findings it is given", () => {
    const fx = vulnerable.find((f) => f.file.includes("v01_"))!;
    const r = suggestFix(fx.code, { remote_name: fx.remote, findings: [{ rule: "NO_RATE_LIMIT", severity: "high" }] });
    expect(r.applied.map((a) => a.rule)).toEqual(["NO_RATE_LIMIT"]);
    expect(r.patched_code).not.toContain("PRICES");
  });

  it("does not add a player parameter when the first parameter may already be the player", () => {
    const code = `R.OnServerEvent:Connect(function(voter, target) if typeof(target) ~= "Instance" then return end print(voter, target) end)`;
    const r = suggestFix(code, { remote_name: "R" });
    expect(r.patched_code).not.toMatch(/function\(player, voter/);
  });

  it("filters player text with SafeText right before it is shown", () => {
    const fx = vulnerable.find((f) => f.file.includes("v32_"))!;
    const r = suggestFix(fx.code, { remote_name: fx.remote });
    expect(r.modules_needed).toContain("SafeText");
    const out = r.patched_code;
    // keeps the fixture's own 20-character cap, and runs after the cooldown
    expect(out).toContain("petName = SafeText.forBroadcast(petName, player, 20)");
    expect(out.indexOf("SafeText.forBroadcast(")).toBeGreaterThan(out.indexOf("last[player] = os.clock()"));
    expect(out.indexOf("SafeText.forBroadcast(")).toBeLessThan(out.indexOf("TextLabel.Text = petName"));
  });

  it("limits client-chosen positions to a short distance and asks for server-side destinations", () => {
    const fx = vulnerable.find((f) => f.file.includes("v35_"))!;
    const r = suggestFix(fx.code, { remote_name: fx.remote });
    expect(r.patched_code).toMatch(/\(destination - rgRoot\.Position\)\.Magnitude > MAX_DESTINATION_DISTANCE/);
    expect(r.manual.find((m) => m.rule === "CLIENT_SETS_POSITION")?.todo).toMatch(/checkpoint|destination id/);
  });

  it("allow-lists client URLs and slows webhook remotes down", () => {
    const url = suggestFix(vulnerable.find((f) => f.file.includes("v37_"))!.code, { remote_name: "FetchImage" });
    expect(url.patched_code).toContain("not ALLOWED_URLS[url]");
    const path = suggestFix(vulnerable.find((f) => f.file.includes("v38_"))!.code, { remote_name: "LookupProfile" });
    expect(path.patched_code).toContain('string.match(username, "^[%w_%-]+$")');
    const hook = suggestFix(vulnerable.find((f) => f.file.includes("v36_"))!.code, { remote_name: "ReportBug" });
    expect(hook.patched_code).toContain("RateLimiter.new(0.2, 3)");
    expect(hook.patched_code).toContain("RemoteValidator.string(message, MAX_MESSAGE_LENGTH)");
    expect(hook.remaining.summary.medium).toBe(0);
  });

  it("hands back findings it has no patch for instead of dropping them", () => {
    const code = `R.OnServerEvent:Connect(function(player, x, y, z)\n\tif typeof(x) ~= "number" or typeof(y) ~= "number" or typeof(z) ~= "number" then return end\n\tplayer.Character:PivotTo(CFrame.new(x, y, z))\nend)`;
    const r = suggestFix(code, { remote_name: "R" });
    expect(r.manual.some((m) => m.rule === "CLIENT_SETS_POSITION" && m.param === "x")).toBe(true);
  });

  it("never edits anything itself: it only returns text", () => {
    const fx = vulnerable[0];
    const before = fx.code;
    suggestFix(fx.code, { remote_name: fx.remote });
    expect(fx.code).toBe(before);
  });
});

function findBin(name: string, env: string): string | undefined {
  if (process.env[env]) return process.env[env];
  const r = spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : undefined;
}
const luauCompile = findBin("luau-compile", "LUAU_COMPILE_BIN");

describe.skipIf(!luauCompile)("patched fixtures are valid Luau (luau-compile)", () => {
  it("compiles every patched vulnerable fixture", () => {
    const dir = mkdtempSync(join(tmpdir(), "rg-fix-"));
    const bad: string[] = [];
    for (const fx of vulnerable) {
      const file = join(dir, fx.file.replace(/\//g, "_"));
      writeFileSync(file, suggestFix(fx.code, { remote_name: fx.remote }).patched_code);
      const r = spawnSync(luauCompile!, ["--null", file], { encoding: "utf8" });
      if (r.status !== 0) bad.push(`${fx.file}: ${r.stdout}${r.stderr}`);
    }
    expect(bad).toEqual([]);
  });
});

describe("suggest_fix with CRLF line endings (Windows checkouts)", () => {
  it("gives the same patch as LF, with CRLF kept", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(__dirname, "..", "eval", "fixtures", "vulnerable");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".luau"))) {
      const lf = readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n");
      const a = suggestFix(lf);
      const b = suggestFix(lf.replace(/\n/g, "\r\n"));
      expect(b.changed, f).toBe(a.changed);
      expect(b.patched_code, f).toBe(a.changed ? a.patched_code.replace(/\n/g, "\r\n") : lf.replace(/\n/g, "\r\n"));
      expect(b.remaining.high_or_critical, f).toEqual(a.remaining.high_or_critical);
      expect(b.patched_code.replace(/\r\n/g, "")).not.toContain("\n");
    }
  });
});
