import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { generateAttacks } from "./attacks/generate.js";
import { suggestFix } from "./fix/fix.js";
import { standardize } from "./format.js";
import { extractHandlers, remoteLeaf, resolveRemotePath } from "./luau/handlers.js";
import { MODULE_NAMES, moduleSource } from "./modules.js";
import { writeReport } from "./report/report.js";
import { auditScripts, CHECKS, type Check } from "./scan/all.js";
import type { ScriptInput } from "./scan/scripts.js";
import { SEVERITIES, SEVERITY_RANK, type Finding, type Severity } from "./types.js";

export const USAGE = `RemoteGuard: security checks for Roblox games.

Usage:
  remoteguard-mcp                         Start the MCP server on stdio (what MCP clients run)
  remoteguard-mcp scan <folder> [options] Scan .lua/.luau files and print a report
  remoteguard-mcp fix <file> [--remote <name>]
                                          Print a suggested patch (unified diff). Never writes files.
  remoteguard-mcp module <Name>           Print a security module (${MODULE_NAMES.join(", ")})
  remoteguard-mcp --version

scan options:
  --json                 Print JSON (standard finding format) instead of Markdown
  --fail-on <severity>   Exit 1 if any finding is at or above this severity (default: high)
  --min-severity <sev>   Only show findings at or above this severity (default: low)
  --checks <list>        Comma-separated: ${CHECKS.join(",")} (default: all)
  --project <file>       Rojo project file used to map files to game paths (default: <folder>/default.project.json)
  --compact              With --json: shorter findings (no evidence or attack Luau)

Exit codes: 0 = nothing at or above --fail-on, 1 = findings at or above --fail-on, 2 = usage error.
`;

const SKIP_DIRS = new Set(["node_modules", ".git", "Packages", "DevPackages", "ServerPackages", ".lune", "dist", "out", "build"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name) && !name.startsWith(".")) walk(p, out);
    } else if (/\.luau?$/i.test(name)) out.push(p);
  }
  return out;
}

interface Mount {
  fs: string;
  game: string;
}

/** Collect `$path` mounts from a Rojo project tree. */
function rojoMounts(projectFile: string): Mount[] {
  const project = JSON.parse(readFileSync(projectFile, "utf8"));
  const root = resolve(projectFile, "..");
  const mounts: Mount[] = [];
  const visit = (node: Record<string, unknown>, path: string[]) => {
    if (typeof node.$path === "string") mounts.push({ fs: resolve(root, node.$path), game: path.join(".") });
    for (const [k, v] of Object.entries(node)) {
      if (!k.startsWith("$") && v && typeof v === "object") visit(v as Record<string, unknown>, [...path, k]);
    }
  };
  if (project.tree) visit(project.tree, []);
  return mounts.sort((a, b) => b.fs.length - a.fs.length);
}

const SCRIPT_EXT = /(\.server|\.client)?\.luau?$/i;

function classFromName(file: string): ScriptInput["class"] {
  if (/\.server\.luau?$/i.test(file)) return "Script";
  if (/\.client\.luau?$/i.test(file)) return "LocalScript";
  return "ModuleScript";
}

/** Map a file to its game path using Rojo conventions (init files name their folder). */
function gamePath(file: string, mounts: Mount[], folder: string): string {
  const m = mounts.find((x) => file === x.fs || file.startsWith(x.fs + sep));
  const base = m ? m.fs : folder;
  const parts = relative(base, file).split(sep).filter(Boolean);
  const last = parts.pop() ?? basename(file);
  const leaf = last.replace(SCRIPT_EXT, "");
  if (leaf !== "init") parts.push(leaf);
  if (m) return [m.game, ...parts].filter(Boolean).join(".") || m.game;
  return relative(folder, file).split(sep).join("/");
}

export function loadFolder(folder: string, projectFile?: string): ScriptInput[] {
  const abs = resolve(folder);
  const proj = projectFile ? resolve(projectFile) : join(abs, "default.project.json");
  const mounts = existsSync(proj) ? rojoMounts(proj) : [];
  return walk(abs).map((file) => ({ path: gamePath(file, mounts, abs), class: classFromName(file), source: readFileSync(file, "utf8") }));
}

const REMOTE_RULES = /^(TRUSTED_CLIENT_VALUE|MISSING_|NO_|CLIENT_|UNBOUNDED_|CODE_EXECUTION|DIRECT_SET|INSTANCE_)/;

/** For remote findings, add the playtest attack that would confirm each one (not run: there is no Studio here). */
function attachAttacks(findings: Finding[], scripts: ScriptInput[]): Finding[] {
  const cache = new Map<string, ReturnType<typeof generateAttacks> | null>();
  return findings.map((f) => {
    if (f.attack || f.source === "dynamic" || !f.remote || !REMOTE_RULES.test(String(f.rule))) return f;
    const s = scripts.find((x) => x.path === f.file);
    if (!s) return f;
    const key = `${s.path}|${f.remote}`;
    if (!cache.has(key)) {
      try {
        const ex = extractHandlers(s.source, { noFallback: true });
        const h = ex.handlers.find((x) => remoteLeaf(x.remoteExpr) === f.remote);
        const path = h ? resolveRemotePath(ex.clean, h.remoteExpr) ?? undefined : undefined;
        cache.set(key, generateAttacks(f.remote, s.source, { remote_path: path }));
      } catch {
        cache.set(key, null);
      }
    }
    const g = cache.get(key);
    const a = g?.attacks.find((x) => x.targets === f.rule && (!f.param || x.description.startsWith(`${f.param}:`))) ?? g?.attacks.find((x) => x.targets === f.rule);
    if (!a) return f;
    return { ...f, attack: { id: a.id, description: a.description, client_luau: a.fire_luau, untested: true } };
  });
}

interface Parsed {
  cmd: string;
  positional: string[];
  flags: Record<string, string | true>;
}

function parse(argv: string[]): Parsed {
  const [cmd = "", ...rest] = argv;
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  const valued = new Set(["fail-on", "min-severity", "checks", "project", "remote"]);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      if (v !== undefined) flags[k] = v;
      else if (valued.has(k)) flags[k] = rest[++i] ?? "";
      else flags[k] = true;
    } else positional.push(a);
  }
  return { cmd, positional, flags };
}

export interface CliIO {
  out: (s: string) => void;
  err: (s: string) => void;
}

const isSeverity = (s: unknown): s is Severity => typeof s === "string" && (SEVERITIES as readonly string[]).includes(s);

/** Returns the exit code. */
export function runCli(argv: string[], io: CliIO, version: string): number {
  const { cmd, positional, flags } = parse(argv);
  if (cmd === "--version" || cmd === "-v" || cmd === "version") {
    io.out(version);
    return 0;
  }
  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    io.out(USAGE);
    return 0;
  }

  if (cmd === "module") {
    const name = positional[0];
    if (!name || !(MODULE_NAMES as string[]).includes(name)) {
      io.err(`Unknown module. Choose one of: ${MODULE_NAMES.join(", ")}`);
      return 2;
    }
    io.out(moduleSource(name));
    return 0;
  }

  if (cmd === "fix") {
    const file = positional[0];
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      io.err(`fix needs a .lua/.luau file.\n\n${USAGE}`);
      return 2;
    }
    const remote = typeof flags.remote === "string" ? flags.remote : undefined;
    const r = suggestFix(readFileSync(file, "utf8"), { remote_name: remote, file });
    if (!r.changed && !r.manual.length) {
      io.out("No change suggested: nothing at medium or above that RemoteGuard can patch.");
      return 0;
    }
    if (r.diff) io.out(r.diff.trimEnd());
    const lines: string[] = [];
    if (r.applied.length) lines.push("", "Changes in the patch:", ...r.applied.map((a) => `  - ${a.rule}${a.param ? ` (${a.param})` : ""}: ${a.change}`));
    if (r.manual.length) lines.push("", "Needs a decision from you:", ...r.manual.map((m) => `  - ${m.rule}${m.param ? ` (${m.param})` : ""}: ${m.todo}`));
    if (r.modules_needed.length) lines.push("", `Modules needed: ${r.modules_needed.join(", ")}. Add each as a ModuleScript in ServerScriptService.RemoteGuard`, "  (print the source with: remoteguard-mcp module <Name>).");
    lines.push("", `After the patch: ${r.remaining.high_or_critical.length ? `still high/critical: ${r.remaining.high_or_critical.map((x) => x.rule).join(", ")}` : "no high or critical findings left"}.`);
    lines.push("Nothing was written. Review the diff, then apply it yourself (e.g. `git apply` or by hand).");
    io.out(lines.join("\n"));
    return 0;
  }

  if (cmd === "scan") {
    const folder = positional[0];
    if (!folder || !existsSync(folder) || !statSync(folder).isDirectory()) {
      io.err(`scan needs a folder.\n\n${USAGE}`);
      return 2;
    }
    const failOn = flags["fail-on"] ?? "high";
    const minSev = flags["min-severity"] ?? "low";
    if (!isSeverity(failOn) || !isSeverity(minSev)) {
      io.err(`--fail-on and --min-severity take one of: ${SEVERITIES.join(", ")}`);
      return 2;
    }
    let checks: Check[] = [...CHECKS];
    if (typeof flags.checks === "string") {
      const list = flags.checks.split(",").map((s) => s.trim()).filter(Boolean);
      const bad = list.filter((c) => !(CHECKS as readonly string[]).includes(c));
      if (bad.length) {
        io.err(`Unknown check(s): ${bad.join(", ")}. Choose from: ${CHECKS.join(", ")}`);
        return 2;
      }
      checks = list as Check[];
    }
    let scripts: ScriptInput[];
    try {
      scripts = loadFolder(folder, typeof flags.project === "string" ? flags.project : undefined);
    } catch (e) {
      io.err(`Could not read ${folder}: ${(e as Error).message}`);
      return 2;
    }
    const r = auditScripts(scripts, checks);
    const findings = attachAttacks(r.findings, scripts);
    const shown = findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[minSev]);
    const failing = findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[failOn]);
    if (flags.json) {
      io.out(JSON.stringify({ scripts_scanned: r.scripts_scanned, handlers: r.handlers, ...standardize(findings, { compact: !!flags.compact, min_severity: minSev }) }, null, 2));
    } else {
      io.out(
        writeReport(shown, {
          title: "RemoteGuard scan",
          place: `${folder} (${r.scripts_scanned} script${r.scripts_scanned === 1 ? "" : "s"}, ${r.handlers.length} remote handler${r.handlers.length === 1 ? "" : "s"})`,
          notes: "Static analysis of files on disk. Attacks listed under a finding were generated but not run: confirm them in a Studio playtest with the MCP server.",
        }).trimEnd(),
      );
    }
    if (failing.length) {
      const hidden = shown.length < findings.length ? ` (${shown.length} shown at ${minSev} or above; ${findings.length} in total)` : "";
      io.err(`remoteguard: ${failing.length} finding(s) at ${failOn} or above${hidden}. Exit code 1.`);
    }
    return failing.length ? 1 : 0;
  }

  io.err(`Unknown command: ${cmd}\n\n${USAGE}`);
  return 2;
}
