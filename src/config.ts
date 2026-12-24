import { existsSync, readFileSync } from "node:fs";

/** remoteguard.json: what a project tells RemoteGuard about itself. */
export interface ProjectConfig {
  /** Your own validation functions, e.g. ["Guard.positiveInt", "Check.*"]. A value passed to one counts as validated. */
  validators?: string[];
  /** Your own rate limit functions, e.g. ["Throttle.allow"]. */
  rate_limiters?: string[];
  /** Findings you decided to accept. `path` matches the remote or script path; `reason` is required. */
  ignore?: { rule: string; path?: string; reason: string }[];
  /** Default for `scan --fail-on`. */
  fail_on?: string;
  /** Default for `scan --checks`. */
  checks?: string[];
}

const NAME = /^[A-Za-z_][\w]*(?:[.:][A-Za-z_]\w*)*(?:[.:]\*)?$/;

export function parseConfig(text: string): ProjectConfig {
  const c = JSON.parse(text);
  if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error("remoteguard.json must be a JSON object");
  for (const key of ["validators", "rate_limiters", "checks"] as const) {
    if (c[key] !== undefined && (!Array.isArray(c[key]) || c[key].some((x: unknown) => typeof x !== "string"))) throw new Error(`remoteguard.json: "${key}" must be a list of names`);
  }
  for (const key of ["validators", "rate_limiters"] as const) {
    const bad = (c[key] ?? []).find((x: string) => !NAME.test(x));
    if (bad !== undefined) throw new Error(`remoteguard.json: "${bad}" in "${key}" is not a function name like Guard.positiveInt or Guard.*`);
  }
  if (c.ignore !== undefined) {
    if (!Array.isArray(c.ignore)) throw new Error('remoteguard.json: "ignore" must be a list');
    for (const i of c.ignore) {
      if (typeof i?.rule !== "string" || typeof i?.reason !== "string" || !i.reason.trim()) throw new Error('remoteguard.json: every "ignore" entry needs a "rule" and a "reason"');
    }
  }
  return c;
}

export function loadConfig(file: string): ProjectConfig {
  return existsSync(file) ? parseConfig(readFileSync(file, "utf8")) : {};
}

let active: ProjectConfig = {};

/** Run a (synchronous) audit with the project's settings. */
export function withConfig<T>(config: ProjectConfig | undefined, run: () => T): T {
  const before = active;
  active = config ?? {};
  try {
    return run();
  } finally {
    active = before;
  }
}

const pattern = (names: string[] | undefined) =>
  names?.length ? names.filter((n) => NAME.test(n)).map((n) => n.replace(/[.:]\*$/, "$STAR").replace(/[.:]/g, "\\s*[.:]\\s*").replace("$STAR", "\\s*[.:]\\s*\\w+")).join("|") || undefined : undefined;

/** Regex source matching a call to one of the project's validators (up to the opening parenthesis). */
export const validatorCall = () => pattern(active.validators);
export const limiterCall = () => pattern(active.rate_limiters);
