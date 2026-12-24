import type { ProjectConfig } from "./config.js";
import { lex } from "./luau/lex.js";
import type { Finding } from "./types.js";

export interface Ignored {
  rule: string;
  path: string;
  line?: number;
  reason: string;
}

/**
 * Comments a script author can write to accept a finding:
 *   -- remoteguard: ignore NO_RATE_LIMIT only used in the tutorial
 *   -- remoteguard: ignore-file NO_STATE_CHECK, NO_RATE_LIMIT internal test place
 * The first applies to the same line or the line below; both need a reason.
 *
 * Backdoor findings can't be ignored from inside a script: the comment could have come with the free model.
 */
const COMMENT = /--\s*remoteguard:\s*(ignore(?:-file)?)\s+([A-Z][A-Z0-9_]*(?:\s*,\s*[A-Z][A-Z0-9_]*)*)[ \t]*(?:[-:][ \t]*)?([^\n]*)/g;

interface Rule {
  file: boolean;
  rules: string[];
  line: number;
  reason: string;
}

function commentRules(source: string): Rule[] {
  if (!/remoteguard:\s*ignore/.test(source)) return [];
  const { clean } = lex(source);
  const out: Rule[] = [];
  for (const m of source.matchAll(COMMENT)) {
    // must really be a comment, not text in a string
    if (clean.slice(m.index!, m.index! + 2) === "--") continue;
    const reason = m[3].trim();
    if (!reason) continue;
    out.push({ file: m[1] === "ignore-file", rules: m[2].split(",").map((r) => r.trim()), line: source.slice(0, m.index!).split("\n").length, reason });
  }
  return out;
}

const glob = (p: string) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i");

export function applyIgnores(
  findings: Finding[],
  sources: Map<string, string> | string,
  config: ProjectConfig = {},
): { findings: Finding[]; ignored: Ignored[] } {
  const cache = new Map<string, Rule[]>();
  const rulesFor = (file: string | undefined): Rule[] => {
    const key = file ?? "";
    if (!cache.has(key)) cache.set(key, commentRules(typeof sources === "string" ? sources : sources.get(key) ?? ""));
    return cache.get(key)!;
  };
  const ignored: Ignored[] = [];
  const kept = findings.filter((f) => {
    const rule = String(f.rule);
    const path = f.remote ?? f.file ?? "unknown";
    const c = rule.startsWith("BACKDOOR_")
      ? undefined
      : rulesFor(f.file).find((r) => r.rules.includes(rule) && (r.file || (f.line !== undefined && (f.line === r.line || f.line === r.line + 1))));
    const g = c ? undefined : (config.ignore ?? []).find((i) => i.rule === rule && (!i.path || glob(i.path).test(path) || (!!f.file && glob(i.path).test(f.file))));
    const reason = c?.reason ?? g?.reason;
    if (reason === undefined) return true;
    ignored.push({ rule, path, line: f.line, reason });
    return false;
  });
  return { findings: kept, ignored };
}
