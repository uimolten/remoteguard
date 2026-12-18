import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface Fixture {
  file: string;
  group: "vulnerable" | "safe";
  /** "tuning" fixtures were used while writing the rules; "holdout" ones were written afterwards and never tuned on. */
  set: "tuning" | "holdout";
  remote: string;
  kind: "Event" | "Function" | "Receipt";
  expect: string[];
  baseline: string;
  code: string;
}

const here = dirname(fileURLToPath(import.meta.url));

export function loadFixtures(): Fixture[] {
  const out: Fixture[] = [];
  const dirs = [
    ["vulnerable", "vulnerable", "tuning"],
    ["safe", "safe", "tuning"],
    ["holdout-vulnerable", "vulnerable", "holdout"],
    ["holdout-safe", "safe", "holdout"],
  ] as const;
  for (const [folder, group, set] of dirs) {
    const dir = join(here, "fixtures", folder);
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".luau")).sort()) {
      const code = readFileSync(join(dir, file), "utf8");
      const tag = (name: string) => new RegExp(`^--\\s*@${name}[ \\t]*(.*)$`, "m").exec(code)?.[1]?.trim();
      out.push({
        file: `${folder}/${file}`,
        group,
        set,
        remote: tag("remote") ?? file,
        kind: tag("kind") === "Function" ? "Function" : tag("kind") === "Receipt" ? "Receipt" : "Event",
        expect: (tag("expect") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
        baseline: tag("baseline") ?? "",
        code,
      });
    }
  }
  return out;
}
