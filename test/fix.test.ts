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
const NEEDS_HUMAN = new Set(["holdout-vulnerable/h02_kick_vote.luau"]);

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
