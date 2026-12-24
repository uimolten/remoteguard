import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateAttacks } from "../src/attacks/generate.js";
import { auditRemote } from "../src/audit/audit.js";
import { checkRun } from "../src/check/check.js";
import { runCli } from "../src/cli.js";
import { parseConfig } from "../src/config.js";
import { standardize } from "../src/format.js";
import { hookSettings } from "../src/hook.js";
import { makeReplayCase, parseReplayCase, proveFix, replayScripts } from "../src/replay.js";
import { auditScripts } from "../src/scan/all.js";

const BAD = `game.ReplicatedStorage.AddCoins.OnServerEvent:Connect(function(player, amount)
	player.leaderstats.Coins.Value += amount
end)
`;

function run(args: string[], stdin = "") {
  const out: string[] = [];
  const err: string[] = [];
  const code = runCli(args, { out: (s) => out.push(s), err: (s) => err.push(s), stdin: () => stdin }, "0.0.0");
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "rg-prj-"));
  for (const [p, src] of Object.entries(files)) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), src);
  }
  return dir;
}
const git = (dir: string, ...a: string[]) => {
  const r = spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
};

describe("finding ids", () => {
  const ids = (code: string) => standardize(auditScripts([{ path: "S.A", class: "Script", source: code }]).findings).findings.map((f) => f.id).sort();
  it("stay the same when other lines are added", () => {
    expect(ids(`-- a comment\n\nlocal x = 1\n${BAD}`)).toEqual(ids(BAD));
  });
  it("are unique when the same code appears twice", () => {
    const two = ids(`${BAD}${BAD}`);
    expect(new Set(two).size).toBe(two.length);
    expect(two.length).toBeGreaterThan(ids(BAD).length);
  });
  it("don't change with min_severity", () => {
    const f = auditScripts([{ path: "S.A", class: "Script", source: BAD + BAD }]).findings;
    const all = new Set(standardize(f).findings.map((x) => x.id));
    for (const x of standardize(f, { min_severity: "high" }).findings) expect(all.has(x.id)).toBe(true);
  });
});

describe("ignoring findings", () => {
  const audit = (source: string, config = {}) => auditScripts([{ path: "ServerScriptService.Coins", class: "Script", source }], undefined, config);
  it("accepts a comment with a reason, and reports it", () => {
    const r = audit(BAD.replace("\tplayer.", "\t-- remoteguard: ignore TRUSTED_CLIENT_VALUE test place only\n\tplayer."));
    expect(r.findings.map((f) => f.rule)).not.toContain("TRUSTED_CLIENT_VALUE");
    expect(r.ignored).toEqual([expect.objectContaining({ rule: "TRUSTED_CLIENT_VALUE", reason: "test place only" })]);
  });
  it("needs a reason, and only covers the next line", () => {
    expect(audit(BAD.replace("\tplayer.", "\t-- remoteguard: ignore TRUSTED_CLIENT_VALUE\n\tplayer.")).ignored).toEqual([]);
    expect(audit("-- remoteguard: ignore TRUSTED_CLIENT_VALUE far away\n\n\n" + BAD).ignored).toEqual([]);
    expect(audit(`local s = "-- remoteguard: ignore-file TRUSTED_CLIENT_VALUE in a string"\n${BAD}`).ignored).toEqual([]);
  });
  it("never lets a script hide its own backdoor", () => {
    const r = audit(`-- remoteguard: ignore-file BACKDOOR_REQUIRE_ASSET_ID trusted\nlocal n = 1234567890\nrequire(n)`);
    expect(r.findings.map((f) => f.rule)).toContain("BACKDOOR_REQUIRE_ASSET_ID");
  });
  it("takes ignore entries from remoteguard.json", () => {
    const r = audit(BAD, { ignore: [{ rule: "NO_RATE_LIMIT", path: "ServerScriptService.*", reason: "limited elsewhere" }] });
    expect(r.findings.map((f) => f.rule)).not.toContain("NO_RATE_LIMIT");
    expect(r.ignored.length).toBe(1);
    expect(() => parseConfig(`{"ignore":[{"rule":"NO_RATE_LIMIT"}]}`)).toThrow(/reason/);
    expect(() => parseConfig(`{"validators":["(.*)+"]}`)).toThrow(/function name/);
  });
});

describe("the project's own validators and limiters", () => {
  const code = `local Remotes = game.ReplicatedStorage.Remotes
Remotes.Donate.OnServerEvent:Connect(function(player, amount)
	if not Gate.pass(player) then return end
	if not Inputs.coins(amount) then return end
	local coins = player.leaderstats.Coins
	if coins.Value < amount then return end
	coins.Value -= amount
end)`;
  it("count once they are configured", () => {
    const rules = (c = {}) => auditScripts([{ path: "S", class: "Script", source: code }], undefined, c).findings.map((f) => f.rule);
    expect(rules()).toEqual(expect.arrayContaining(["MISSING_TYPE_CHECK", "NO_RATE_LIMIT"]));
    const after = rules({ validators: ["Inputs.*"], rate_limiters: ["Gate.pass"] });
    for (const r of ["MISSING_TYPE_CHECK", "MISSING_NUMERIC_VALIDATION", "NO_RATE_LIMIT"]) expect(after).not.toContain(r);
  });
  it("does not leak into the next audit", () => {
    expect(auditRemote(code, "Donate").findings.map((f) => f.rule)).toContain("NO_RATE_LIMIT");
  });
});

describe("scan: baseline, changed files, SARIF", () => {
  it("only fails on new findings", () => {
    const dir = project({ "a.server.luau": BAD });
    const base = join(dir, "remoteguard-baseline.json");
    expect(run(["scan", dir]).code).toBe(1);
    expect(run(["scan", dir, "--update-baseline"]).code).toBe(0);
    expect(run(["scan", dir, "--baseline", base]).code).toBe(0);
    writeFileSync(join(dir, "a.server.luau"), "-- moved down\n" + BAD);
    writeFileSync(join(dir, "b.server.luau"), BAD.replace("AddCoins", "AddMore"));
    const r = run(["scan", dir, "--baseline", base]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("AddMore");
    expect(r.out).not.toContain("`AddCoins`");
    writeFileSync(join(dir, "a.server.luau"), "return\n");
    writeFileSync(join(dir, "b.server.luau"), "return\n");
    expect(run(["scan", dir, "--baseline", base]).err).toMatch(/0 new, [1-9]\d* fixed, 0 remaining/);
    expect(run(["scan", dir, "--baseline", join(dir, "nope.json")]).code).toBe(2);
  });

  it("limits the report to changed files, including new ones", () => {
    const dir = project({ "old.server.luau": BAD });
    git(dir, "init", "-q");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "x");
    expect(run(["scan", dir, "--changed", "HEAD"]).code).toBe(0);
    writeFileSync(join(dir, "new.server.luau"), BAD.replace("AddCoins", "AddGems"));
    const r = run(["scan", dir, "--changed", "HEAD"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("AddGems");
    expect(r.out).not.toContain("AddCoins");
    expect(run(["scan", dir, "--changed", "--output=x"]).code).toBe(2);
    expect(run(["scan", dir, "--changed", "no-such-ref"]).code).toBe(2);
  });

  it("writes SARIF with file locations and stable fingerprints", () => {
    const dir = project({ "src/my game/a.server.luau": BAD });
    const file = join(dir, "out.sarif");
    run(["scan", dir, "--sarif", file]);
    const s = JSON.parse(readFileSync(file, "utf8"));
    expect(s.version).toBe("2.1.0");
    const hit = s.runs[0].results.find((x: { ruleId: string }) => x.ruleId === "TRUSTED_CLIENT_VALUE");
    expect(hit.level).toBe("error");
    expect(hit.locations[0].physicalLocation).toEqual({ artifactLocation: { uri: "src/my%20game/a.server.luau" }, region: { startLine: 2 } });
    expect(hit.partialFingerprints["remoteguardId/v1"]).toMatch(/^RG-/);
    expect(s.runs[0].tool.driver.rules[hit.ruleIndex].id).toBe(hit.ruleId);
  });
});

describe("Claude Code hook", () => {
  const event = (file: string, cwd = ".") => JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Edit", cwd, tool_input: { file_path: file } });
  it("reports high and critical findings in the edited file only", () => {
    const dir = project({ "remoteguard.json": "{}", "bad.server.luau": BAD, "good.server.luau": "print('hi')\n" });
    const r = run(["hook"], event(join(dir, "bad.server.luau")));
    expect(r.code).toBe(2);
    expect(r.err).toContain("TRUSTED_CLIENT_VALUE");
    expect(run(["hook"], event(join(dir, "good.server.luau"))).code).toBe(0);
    expect(run(["hook"], event("bad.server.luau", dir)).code).toBe(2);
  });
  it("stays quiet for other files, bad input and known findings", () => {
    const dir = project({ "remoteguard.json": "{}", "bad.server.luau": BAD });
    expect(run(["hook"], event(join(dir, "README.md"))).code).toBe(0);
    expect(run(["hook"], "not json").code).toBe(0);
    run(["scan", dir, "--update-baseline"]);
    expect(run(["hook"], event(join(dir, "bad.server.luau"))).code).toBe(0);
    writeFileSync(join(dir, "remoteguard.json"), "{broken");
    expect(run(["hook"], event(join(dir, "bad.server.luau"))).code).toBe(1);
  });
  it("init only writes with --write, and keeps existing settings", () => {
    const dir = project({ ".claude/settings.json": JSON.stringify({ permissions: { allow: ["Read"] }, hooks: { PostToolUse: [{ matcher: "X", hooks: [] }] } }) });
    expect(run(["init", dir]).code).toBe(0);
    expect(existsSync(join(dir, ".mcp.json"))).toBe(false);
    run(["init", dir, "--write"]);
    run(["init", dir, "--write"]);
    const s = JSON.parse(readFileSync(join(dir, ".claude/settings.json"), "utf8"));
    expect(s.permissions.allow).toEqual(["Read"]);
    expect(s.hooks.PostToolUse.length).toBe(2);
    expect(JSON.parse(readFileSync(join(dir, ".mcp.json"), "utf8")).mcpServers.remoteguard.command).toBe("npx");
    expect(hookSettings(s)).toEqual(s);
  });
});

describe("replay and prove_fix", () => {
  const g = generateAttacks("AddCoins", BAD, { remote_path: "ReplicatedStorage.AddCoins", baseline_args: ["5"] });
  const C = "player.leaderstats.Coins";
  /** What the probe would report if each attack moved the coins by this much. */
  const results = (attacks: typeof g.attacks, delta: (a: (typeof g.attacks)[number]) => number | string) => ({
    remote: "ReplicatedStorage.AddCoins",
    attacks: attacks.map((a) => {
      const d = delta(a);
      return { id: a.id, remote: a.remote_path, category: a.category, expect: a.expect, targets: a.targets, sent: a.count, received: a.count, before: d === 0 ? {} : { [C]: 100 }, after: d === 0 ? {} : { [C]: typeof d === "string" ? d : 100 + d } };
    }),
  });
  const first = checkRun(results(g.attacks, (a) => (a.category === "baseline" ? 5 : a.category === "spam_burst" ? 200 : a.category === "nan" ? "NaN" : a.category === "huge_number" ? 1e15 : 0)) as never);
  const kase = parseReplayCase(JSON.stringify(makeReplayCase(first, g.attacks)));

  it("keeps the normal call and the attacks that worked", () => {
    expect(kase.attacks.map((a) => a.category).sort()).toEqual(["baseline", "huge_number", "nan", "spam_burst"]);
    const r = replayScripts(kase);
    expect(r.client_attack_luau).toContain("0/0");
    expect(r.client_attack_luau).toContain("IsStudio()");
    expect(r.server_probe_luau).toContain("IsRunning()");
  });
  it("says fixed only when attacks are blocked and the normal call still works", () => {
    const fixed = proveFix(kase, results(kase.attacks as never, (a) => (a.category === "baseline" ? 5 : a.category === "spam_burst" ? 15 : 0)) as never);
    expect(fixed.verdict).toBe("fixed");
    expect(fixed.markdown).toContain("blocked");
    const partly = proveFix(kase, results(kase.attacks as never, (a) => (a.category === "baseline" ? 5 : a.category === "nan" ? "NaN" : 0)) as never);
    expect(partly.verdict).toBe("still_exploitable");
    expect(partly.markdown).toContain("**still works**");
    expect(proveFix(kase, results(kase.attacks as never, () => 0) as never).verdict).toBe("blocked_but_normal_use_changed");
    expect(proveFix(kase, { attacks: [] }).verdict).toBe("incomplete");
  });
  it("rejects cases it did not make", () => {
    expect(() => parseReplayCase(`{"format":"x"}`)).toThrow();
    expect(() => parseReplayCase(JSON.stringify({ ...kase, attacks: [{ ...kase.attacks[0], count: 1e9 }] }))).toThrow();
  });
  it("waits long enough to measure handlers that wait before acting", () => {
    const slow = generateAttacks("Buy", `R.Buy.OnServerEvent:Connect(function(p, id) task.wait(2) p.leaderstats.Coins.Value -= 1 end)`, { remote_path: "ReplicatedStorage.Buy" });
    expect(slow.attacks[0].settle).toBeCloseTo(2.6);
    expect(slow.client_attack_luau).toContain("end, 2.6 }");
    expect(slow.client_attack_luau).toContain("end, SETTLE }");
  });
});

describe("files the Rojo project does not map", () => {
  it("rates loadstring in an offline test harness low, and the same code inside the game high", () => {
    const code = `local f = loadstring(readSource("x"))\nf()\n`;
    const dir = project({
      "default.project.json": JSON.stringify({ name: "g", tree: { $className: "DataModel", ServerScriptService: { $path: "src" } } }),
      "src/Main.server.luau": code,
      "tests/Harness.luau": code,
    });
    const found = JSON.parse(run(["scan", dir, "--json", "--checks", "backdoors"]).out).findings.filter((f: any) => f.rule === "BACKDOOR_LOADSTRING");
    const at = (p: RegExp) => found.find((f: any) => p.test(f.path)).severity;
    expect(at(/Main/)).toBe("high");
    expect(at(/Harness/)).toBe("low");
  });
});
