import { describe, expect, it } from "vitest";
import { runStaticEval } from "../eval/metrics.js";

// Regression guard for the eval set. The numbers in the README come from `npm run eval`.
describe("static eval set", () => {
  const m = runStaticEval();
  it("has 10+ planted vulnerable remotes and several safe ones", () => {
    expect(m.all.vulnerable).toBeGreaterThanOrEqual(10);
    expect(m.all.safe).toBeGreaterThanOrEqual(5);
  });
  it("detects every planted bug in the tuning set with no false positives", () => {
    expect(m.tuning.detectionRate).toBe(1);
    expect(m.tuning.falsePositives).toBe(0);
  });
  it("keeps held-out performance from regressing", () => {
    expect(m.holdout.detectionRate).toBeGreaterThanOrEqual(0.8);
    expect(m.holdout.falsePositives).toBeLessThanOrEqual(1);
  });
});
