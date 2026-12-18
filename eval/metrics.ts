import { auditRemote } from "../src/audit/audit.js";
import { SEVERITY_RANK, type Severity } from "../src/types.js";
import { loadFixtures, type Fixture } from "./fixtures.js";

export interface FixtureResult {
  fixture: Fixture;
  rulesFired: string[];
  missing: string[];
  detected: boolean;
  worst: Severity | "none";
  falsePositive: boolean;
  fpFindings: string[];
}

export interface SetMetrics {
  vulnerable: number;
  detected: number;
  detectionRate: number;
  expectedRules: number;
  matchedRules: number;
  ruleRecall: number;
  safe: number;
  falsePositives: number;
  falsePositiveRate: number;
}

export interface StaticMetrics {
  results: FixtureResult[];
  tuning: SetMetrics;
  holdout: SetMetrics;
  all: SetMetrics;
}

/** A finding at or above this severity on a safe remote counts as a false positive. */
export const FP_THRESHOLD: Severity = "medium";

export function evaluateFixture(fixture: Fixture): FixtureResult {
  const audit = auditRemote(fixture.code, fixture.remote);
  const fired = [...new Set(audit.findings.filter((f) => f.severity !== "info").map((f) => String(f.rule)))];
  const significant = audit.findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[FP_THRESHOLD]);
  const missing = fixture.expect.filter((r) => !fired.includes(r));
  return {
    fixture,
    rulesFired: fired,
    missing,
    detected: fixture.group === "vulnerable" && missing.length === 0,
    worst: audit.findings[0]?.severity ?? "none",
    falsePositive: fixture.group === "safe" && significant.length > 0,
    fpFindings: fixture.group === "safe" ? significant.map((f) => `${f.rule}(${f.severity}): ${f.title}`) : [],
  };
}

function summarize(results: FixtureResult[]): SetMetrics {
  const vuln = results.filter((r) => r.fixture.group === "vulnerable");
  const safe = results.filter((r) => r.fixture.group === "safe");
  const expectedRules = vuln.reduce((n, r) => n + r.fixture.expect.length, 0);
  const matchedRules = vuln.reduce((n, r) => n + (r.fixture.expect.length - r.missing.length), 0);
  const detected = vuln.filter((r) => r.detected).length;
  const fps = safe.filter((r) => r.falsePositive).length;
  return {
    vulnerable: vuln.length,
    detected,
    detectionRate: vuln.length ? detected / vuln.length : 0,
    expectedRules,
    matchedRules,
    ruleRecall: expectedRules ? matchedRules / expectedRules : 0,
    safe: safe.length,
    falsePositives: fps,
    falsePositiveRate: safe.length ? fps / safe.length : 0,
  };
}

export function runStaticEval(): StaticMetrics {
  const results = loadFixtures().map(evaluateFixture);
  return {
    results,
    tuning: summarize(results.filter((r) => r.fixture.set === "tuning")),
    holdout: summarize(results.filter((r) => r.fixture.set === "holdout")),
    all: summarize(results),
  };
}
