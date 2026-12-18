import { describe, expect, it } from "vitest";
import { writeReport } from "../src/report/report.js";
import { auditRemote } from "../src/audit/audit.js";

describe("write_report", () => {
  it("renders summary, sorted sections, evidence, attack and fix", () => {
    const stat = auditRemote(`R.OnServerEvent:Connect(function(player, price)\nplayer.leaderstats.Coins.Value -= price\nend)`, "BuyItem").findings;
    const md = writeReport(
      [
        ...stat,
        { rule: "NO_RATE_LIMIT", severity: "high", title: "Playtest confirmed: burst", detail: "40 calls took effect", remote: "BuyItem", source: "dynamic",
          attack: { id: "A09_spam_burst", description: "burst", client_luau: "for _ = 1, 40 do R:FireServer() end" } },
      ],
      { place: "Test Place" },
    );
    expect(md).toMatch(/^# Roblox remote security report/);
    expect(md).toContain("**Place:** Test Place");
    expect(md).toContain("| 🟥 CRITICAL |");
    expect(md.indexOf("CRITICAL:")).toBeLessThan(md.indexOf("MEDIUM:"));
    expect(md).toContain("for _ = 1, 40 do R:FireServer() end");
    expect(md).toContain("**Suggested fix:**");
  });

  it("says so when there is nothing to report", () => {
    expect(writeReport([])).toContain("No issues found");
  });
});
