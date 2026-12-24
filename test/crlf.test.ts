import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateAttacks } from "../src/attacks/generate.js";
import { auditRemote } from "../src/audit/audit.js";
import { standardize } from "../src/format.js";
import { auditScripts } from "../src/scan/all.js";

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.luau$/.test(p) ? [p] : [];
  });

// git on Windows checks files out with \r\n, so this has to be tested on every system
describe("Windows line endings", () => {
  const files = [...walk("eval/fixtures"), ...walk("eval/scanners"), ...walk("modules"), ...walk("lab")];
  it("give exactly the same findings, ids and attacks", () => {
    expect(files.length).toBeGreaterThan(200);
    const results = (source: string, file: string) => {
      const path = /client/i.test(file) ? "StarterPlayer.StarterPlayerScripts.X" : "ServerScriptService.X";
      const cls = /client/i.test(file) ? "LocalScript" : "Script";
      return {
        scan: standardize(auditScripts([{ path, class: cls, source }]).findings),
        remote: auditRemote(source, "").findings,
        attacks: file.includes("fixtures") ? generateAttacks("X", source, {}).attacks : [],
      };
    };
    const differ: string[] = [];
    for (const f of files) {
      const lf = readFileSync(f, "utf8").replace(/\r\n/g, "\n");
      if (JSON.stringify(results(lf, f)) !== JSON.stringify(results(lf.replace(/\n/g, "\r\n"), f))) differ.push(f);
    }
    expect(differ).toEqual([]);
  }, 60_000);
});
