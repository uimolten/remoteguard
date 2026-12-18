import { describe, expect, it } from "vitest";
import { checkResult, checkRun, diffState } from "../src/check/check.js";

const base = { "player.leaderstats.Coins": 100, "victim.Humanoid.Health": 100, "victim.OwnedPart.exists": true, "core.ReplicatedStorage#children": 5 };

describe("check_result", () => {
  it("passes when invalid input changes nothing", () => {
    expect(checkResult(base, { ...base }, { id: "a", expect: "no_change" }).verdict).toBe("ok");
  });

  it("flags currency gained from invalid input", () => {
    const r = checkResult(base, { ...base, "player.leaderstats.Coins": 1e9 }, { id: "a", expect: "no_change" });
    expect(r).toMatchObject({ verdict: "vulnerable", severity: "critical" });
  });

  it("flags NaN written to state, even on a baseline call", () => {
    const r = checkResult(base, { ...base, "player.leaderstats.Coins": "NaN" }, { id: "a", expect: "baseline" });
    expect(r.verdict).toBe("vulnerable");
    expect(r.reasons[0]).toMatch(/non-finite/);
  });

  it("flags negative balances", () => {
    const r = checkResult(base, { ...base, "player.leaderstats.Coins": -50 }, { id: "a", expect: "no_change" });
    expect(r.severity).toBe("high");
  });

  it("flags changes to the decoy other player and core containers", () => {
    expect(checkResult(base, { ...base, "victim.Humanoid.Health": 0 }, { id: "a" }).severity).toBe("critical");
    expect(checkResult(base, { ...base, "core.ReplicatedStorage#children": 4 }, { id: "a" }).severity).toBe("critical");
  });

  it("reports accepted-but-harmless changes as suspicious", () => {
    const r = checkResult({ "character.Humanoid.WalkSpeed": 16 }, { "character.Humanoid.WalkSpeed": 1000 }, { id: "a", expect: "no_change" });
    expect(r).toMatchObject({ verdict: "suspicious", severity: "medium" });
  });

  it("measures spam bursts against the baseline call", () => {
    const one = diffState(base, { ...base, "player.leaderstats.Coins": 101 });
    const unlimited = checkResult(base, { ...base, "player.leaderstats.Coins": 140 }, { id: "b", expect: "bounded", sent: 40 }, one);
    expect(unlimited).toMatchObject({ verdict: "vulnerable", severity: "high" });
    const limited = checkResult(base, { ...base, "player.leaderstats.Coins": 101 }, { id: "b", expect: "bounded", sent: 40 }, one);
    expect(limited.verdict).toBe("ok");
  });

  it("ignores keys on request", () => {
    expect(checkResult({ t: 1 }, { t: 2 }, { id: "a", expect: "no_change" }, [], [/^t$/]).verdict).toBe("ok");
  });
});

describe("check_run", () => {
  it("judges a whole run and produces findings with the attack luau", () => {
    const run = {
      remote: "ReplicatedStorage.Remotes.AddCoins",
      attacks: [
        { id: "A01_baseline", category: "baseline", expect: "baseline" as const, sent: 1, received: 1, before: base, after: { ...base, "player.leaderstats.Coins": 105 } },
        { id: "A02_nan_p1", category: "nan", expect: "no_change" as const, targets: "MISSING_NUMERIC_VALIDATION", description: "amount: NaN", sent: 1, received: 1, before: base, after: { ...base, "player.leaderstats.Coins": "NaN" } },
        { id: "A03_wrong_type_p1", category: "wrong_type", expect: "no_change" as const, sent: 1, received: 1, before: base, after: base },
        { id: "A04_spam_burst", category: "spam_burst", expect: "bounded" as const, targets: "NO_RATE_LIMIT", description: "burst", sent: 40, received: 40, before: base, after: { ...base, "player.leaderstats.Coins": 300 } },
        { id: "A05_empty", category: "nil", expect: "no_change" as const, sent: 1, received: 1, before: [], after: [] },
      ],
    };
    const s = checkRun(run as never, [], { A02_nan_p1: "R:FireServer(0/0)" });
    expect(s).toMatchObject({ total: 5, vulnerable: 2, ok: 3 });
    expect(s.findings.map((f) => f.rule)).toEqual(["MISSING_NUMERIC_VALIDATION", "NO_RATE_LIMIT"]);
    expect(s.findings[0].attack?.client_luau).toBe("R:FireServer(0/0)");
  });
});
