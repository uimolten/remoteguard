import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadFolder, runCli } from "../src/cli.js";
import { suggestFix } from "../src/fix/fix.js";

const FIX = join(__dirname, "..", "eval", "fixtures");

function run(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runCli(args, { out: (s) => out.push(s), err: (s) => err.push(s) }, "0.2.0");
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "rg-cli-"));
  writeFileSync(
    join(dir, "default.project.json"),
    JSON.stringify({
      name: "t",
      tree: {
        $className: "DataModel",
        ServerScriptService: { Server: { $path: "src/server" } },
        ReplicatedStorage: { Shared: { $path: "src/shared" } },
      },
    }),
  );
  for (const [p, src] of Object.entries(files)) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), src);
  }
  return dir;
}

/** Apply a unified diff produced by unifiedDiff (enough for round-trip tests). */
function applyDiff(original: string, diff: string): string {
  const src = original.split("\n");
  const out: string[] = [];
  let pos = 0;
  const lines = diff.split("\n");
  for (let i = 2; i < lines.length; i++) {
    const h = /^@@ -(\d+),(\d+) \+\d+,\d+ @@/.exec(lines[i]);
    if (!h) continue;
    const start = Number(h[2]) === 0 ? Number(h[1]) : Number(h[1]) - 1;
    while (pos < start) out.push(src[pos++]);
    for (i++; i < lines.length && !lines[i].startsWith("@@"); i++) {
      const l = lines[i];
      if (l.startsWith("+")) out.push(l.slice(1));
      else if (l.startsWith("-")) pos++;
      else if (l.startsWith(" ")) {
        out.push(src[pos++]);
      }
    }
    i--;
  }
  while (pos < src.length) out.push(src[pos++]);
  return out.join("\n");
}

describe("CLI", () => {
  it("scan: maps Rojo paths, reports findings with untested attacks, exits 1", () => {
    const dir = project({ "src/server/Shop.server.luau": readFileSync(join(FIX, "vulnerable", "v01_buy_client_price.luau"), "utf8") });
    const r = run(["scan", dir]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("ServerScriptService.Server.Shop");
    expect(r.out).toContain("TRUSTED_CLIENT_VALUE");
    expect(r.out).toContain("not run yet");
    expect(r.out).toContain('game:GetService("ReplicatedStorage").Remotes.BuyItem:FireServer(');
    expect(r.err).toMatch(/finding\(s\) at high or above/);
  });

  it("scan --json prints standard findings; --fail-on critical changes the exit code", () => {
    const dir = project({ "src/server/Spam.server.luau": 'game.ReplicatedStorage.Ping.OnServerEvent:Connect(function(player, msg)\n  if typeof(msg) ~= "string" or #msg > 50 then return end\n  player:SetAttribute("LastPing", msg)\n  player.leaderstats.Coins.Value += 1\nend)' });
    const j = run(["scan", dir, "--json"]);
    const body = JSON.parse(j.out);
    expect(body.scripts_scanned).toBe(1);
    for (const f of body.findings) {
      expect(Object.keys(f)).toEqual(expect.arrayContaining(["id", "severity", "category", "path", "exploit_scenario", "fix_instructions"]));
    }
    expect(body.findings.some((f: { severity: string }) => f.severity === "critical")).toBe(false);
    expect(j.code).toBe(1);
    expect(run(["scan", dir, "--fail-on", "critical"]).code).toBe(0);
  });

  it("scan: safe fixtures exit 0", () => {
    const dir = project({});
    mkdirSync(join(dir, "src", "server"), { recursive: true });
    for (const f of readdirSync(join(FIX, "safe")).slice(0, 8)) copyFileSync(join(FIX, "safe", f), join(dir, "src", "server", f.replace(".luau", ".server.luau")));
    const r = run(["scan", dir, "--checks", "remotes"]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
  });

  it("scan: client visibility comes from the Rojo project (webhook in ReplicatedStorage is critical)", () => {
    const hook = 'return { url = "https://discord.com/api/webhooks/123456789012345678/REMOTEGUARD-FAKE-TOKEN-for-tests-only-0000" }';
    const dir = project({ "src/shared/Log/init.luau": hook, "src/server/Log.luau": hook });
    const scripts = loadFolder(dir);
    expect(scripts.map((s) => s.path).sort()).toEqual(["ReplicatedStorage.Shared.Log", "ServerScriptService.Server.Log"]);
    const body = JSON.parse(run(["scan", dir, "--json", "--checks", "exposure"]).out);
    const sev = Object.fromEntries(body.findings.map((f: { file?: string; path: string; severity: string }) => [f.file ?? f.path, f.severity]));
    expect(sev["ReplicatedStorage.Shared.Log"]).toBe("critical");
    expect(sev["ServerScriptService.Server.Log"]).toBe("medium");
  });

  it("usage errors exit 2", () => {
    expect(run(["scan"]).code).toBe(2);
    expect(run(["scan", "/definitely/not/here"]).code).toBe(2);
    expect(run(["scan", ".", "--fail-on", "nope"]).code).toBe(2);
    expect(run(["scan", ".", "--checks", "remotes,bogus"]).code).toBe(2);
    expect(run(["frobnicate"]).code).toBe(2);
    expect(run(["module", "Nope"]).code).toBe(2);
  });

  it("fix prints a diff and never writes the file", () => {
    const dir = project({ "src/server/Shop.server.luau": readFileSync(join(FIX, "vulnerable", "v01_buy_client_price.luau"), "utf8") });
    const file = join(dir, "src/server/Shop.server.luau");
    const before = readFileSync(file, "utf8");
    const r = run(["fix", file]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("@@");
    expect(r.out).toContain("RemoteValidator");
    expect(r.out).toContain("Nothing was written");
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(run(["fix", join(FIX, "safe", "s01_buy_item_safe.luau")]).out).toContain("No change suggested");
  });

  it("module and --version", () => {
    expect(run(["module", "SafeDataStore"]).out).toContain("UpdateAsync");
    expect(run(["--version"]).out).toBe("0.2.0");
  });

  it("every suggested diff applies back to the patched code", () => {
    for (const group of ["vulnerable", "holdout-vulnerable"]) {
      for (const f of readdirSync(join(FIX, group)).filter((x) => x.endsWith(".luau"))) {
        const code = readFileSync(join(FIX, group, f), "utf8");
        const r = suggestFix(code, { file: f });
        if (!r.changed) continue;
        expect(applyDiff(code, r.diff), f).toBe(r.patched_code);
      }
    }
  });
});
