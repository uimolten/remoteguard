import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { generateAttacks } from "./attacks/generate.js";
import { compare, makeBaseline, readBaseline } from "./baseline.js";
import { loadConfig, type ProjectConfig } from "./config.js";
import { suggestFix } from "./fix/fix.js";
import { editedFile, HOOK_COMMAND, hookSettings, mcpSettings, projectRoot } from "./hook.js";
import { TEMPLATE_KINDS, template } from "./templates.js";
import { toSarif } from "./report/sarif.js";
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
  remoteguard-mcp template <kind>         Print a secure remote handler (${TEMPLATE_KINDS.join(", ")})
  remoteguard-mcp init [folder] [--write] Set up Claude Code for a project: the MCP server, plus a hook that checks
                                          every Luau file Claude edits. Only prints unless you pass --write.
  remoteguard-mcp hook                    What that hook runs (reads the edit from stdin)
  remoteguard-mcp --version

scan options:
  --json                 Print JSON (standard finding format) instead of Markdown
  --fail-on <severity>   Exit 1 if any finding is at or above this severity (default: high)
  --min-severity <sev>   Only show findings at or above this severity (default: low)
  --checks <list>        Comma-separated: ${CHECKS.join(",")} (default: all)
  --project <file>       Rojo project file used to map files to game paths (default: <folder>/default.project.json)
  --baseline <file>      Only fail on findings that are not in this file, and show what is new, fixed and remaining
  --update-baseline      Write the current findings to the --baseline file (default: remoteguard-baseline.json)
  --changed <git ref>    Only report files changed since this commit or branch (the whole project is still read)
  --sarif <file>         Also write SARIF, for GitHub code scanning
  --config <file>        Project settings (default: <folder>/remoteguard.json)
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
    } else if (/\.luau?$/i.test(name) && !/\.d\.luau?$/i.test(name)) out.push(p); // .d.luau: type definitions, not code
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
  return walk(abs).map((file) => ({
    path: gamePath(file, mounts, abs), class: classFromName(file), source: readFileSync(file, "utf8"), disk: file,
    ...(mounts.length && !mounts.some((x) => file === x.fs || file.startsWith(x.fs + sep)) ? { outside_project: true } : {}),
  }));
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
  const valued = new Set(["fail-on", "min-severity", "checks", "project", "remote", "baseline", "changed", "sarif", "config"]);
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
  /** Reads all of stdin (for `hook`). */
  stdin?: () => string;
}

/** Luau files changed since a commit, including new ones git doesn't track yet. */
function changedFiles(folder: string, ref: string): Set<string> | string {
  if (ref.startsWith("-") || !ref.trim()) return `"${ref}" is not a commit or branch`;
  const git = (...args: string[]) => spawnSync("git", ["-C", folder, ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
  const root = git("rev-parse", "--show-toplevel");
  if (root.status !== 0) return `${folder} is not in a git repository`;
  const diff = git("diff", "--name-only", "-z", "--diff-filter=d", ref, "--");
  if (diff.status !== 0) return `git could not compare with "${ref}": ${diff.stderr.trim().split("\n")[0]}`;
  const fresh = git("ls-files", "--others", "--exclude-standard", "-z", "--full-name", "--", ":/");
  return new Set([...diff.stdout.split("\0"), ...fresh.stdout.split("\0")].filter(Boolean).map((f) => resolve(root.stdout.trim(), f)));
}

const readJson = (file: string): Record<string, unknown> => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});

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

  if (cmd === "template") {
    const kind = positional[0];
    if (!kind || !(TEMPLATE_KINDS as string[]).includes(kind)) {
      io.err(`Unknown template. Choose one of: ${TEMPLATE_KINDS.join(", ")}`);
      return 2;
    }
    const t = template(kind);
    io.out(t.code.trimEnd());
    io.err(`Needs these modules in ServerScriptService.RemoteGuard: ${t.modules_needed.join(", ")} (remoteguard-mcp module <Name>)`);
    return 0;
  }

  if (cmd === "init") {
    const root = resolve(positional[0] ?? ".");
    if (!existsSync(root) || !statSync(root).isDirectory()) {
      io.err(`${root} is not a folder.`);
      return 2;
    }
    const targets: [string, Record<string, unknown>][] = [];
    try {
      targets.push([join(root, ".mcp.json"), mcpSettings(readJson(join(root, ".mcp.json")))]);
      targets.push([join(root, ".claude", "settings.json"), hookSettings(readJson(join(root, ".claude", "settings.json")))]);
    } catch (e) {
      io.err(`Could not read the existing settings: ${(e as Error).message}. Nothing was changed.`);
      return 2;
    }
    for (const [file, value] of targets) {
      const next = JSON.stringify(value, null, 2) + "\n";
      if (existsSync(file) && JSON.stringify(JSON.parse(readFileSync(file, "utf8"))) === JSON.stringify(value)) {
        io.out(`${file}: already set up`);
      } else if (flags.write) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, next);
        io.out(`${file}: written`);
      } else io.out(`${file} would become:\n${next}`);
    }
    io.out(flags.write
      ? `Done. Restart Claude Code in this folder. After every Luau edit it runs \`${HOOK_COMMAND}\` and tells Claude about high and critical findings.`
      : "Nothing was written. Run again with --write to save these files.");
    return 0;
  }

  if (cmd === "hook") {
    // PostToolUse: exit code 2 shows stderr to Claude; anything else lets it carry on
    const file = editedFile(io.stdin?.() ?? "");
    if (!file || !existsSync(file)) return 0;
    try {
      const root = projectRoot(file);
      const config = loadConfig(join(root, "remoteguard.json"));
      let scripts = loadFolder(root);
      if (!scripts.some((s) => s.disk === file)) scripts = [{ path: basename(file), class: classFromName(file), source: readFileSync(file, "utf8"), disk: file }];
      const here = scripts.find((s) => s.disk === file)!.path;
      const known = new Set(readBaseline(join(root, "remoteguard-baseline.json")));
      const r = auditScripts(scripts, CHECKS, config);
      const bad = standardize(r.findings).findings.filter((f) => (f.file ?? f.path) === here && SEVERITY_RANK[f.severity] >= SEVERITY_RANK.high && !known.has(f.id));
      if (!bad.length) return 0;
      io.err([
        `RemoteGuard found ${bad.length} serious security problem${bad.length === 1 ? "" : "s"} in ${relative(root, file)}:`,
        ...bad.slice(0, 10).map((f) => `- ${f.severity.toUpperCase()} ${f.rule}${f.line ? ` line ${f.line}` : ""}: ${f.title}. ${f.exploit_scenario} Fix: ${f.fix_instructions}`),
        ...(bad.length > 10 ? [`- and ${bad.length - 10} more (run remoteguard-mcp scan)`] : []),
      ].join("\n"));
      return 2;
    } catch (e) {
      // never block editing because the check itself failed
      io.err(`remoteguard hook: ${(e as Error).message}`);
      return 1;
    }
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
    let config: ProjectConfig;
    try {
      if (typeof flags.config === "string" && !existsSync(flags.config)) throw new Error("no such file");
      config = loadConfig(typeof flags.config === "string" ? flags.config : join(folder, "remoteguard.json"));
    } catch (e) {
      io.err(`Could not read the project settings: ${(e as Error).message}`);
      return 2;
    }
    const failOn = flags["fail-on"] ?? config.fail_on ?? "high";
    const minSev = flags["min-severity"] ?? "low";
    if (!isSeverity(failOn) || !isSeverity(minSev)) {
      io.err(`--fail-on and --min-severity take one of: ${SEVERITIES.join(", ")}`);
      return 2;
    }
    let checks: Check[] = [...CHECKS];
    const wanted = typeof flags.checks === "string" ? flags.checks : config.checks?.join(",");
    if (wanted) {
      const list = wanted.split(",").map((s) => s.trim()).filter(Boolean);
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
    const r = auditScripts(scripts, checks, config);
    let raw = r.findings;
    let ignored = r.ignored;
    if (typeof flags.changed === "string") {
      const changed = changedFiles(folder, flags.changed);
      if (typeof changed === "string") {
        io.err(changed);
        return 2;
      }
      const paths = new Set(scripts.filter((s) => changed.has(s.disk!)).map((s) => s.path));
      raw = raw.filter((f) => paths.has(f.file ?? f.remote ?? ""));
      ignored = ignored.filter((i) => paths.has(i.path));
      io.err(`remoteguard: ${paths.size} of ${scripts.length} scripts changed since ${flags.changed}`);
    }
    const findings = attachAttacks(raw, scripts);
    const all = standardize(findings, { compact: !!flags.compact });

    // ---- baseline ----
    const baselineFile = typeof flags.baseline === "string" ? flags.baseline : flags["update-baseline"] ? join(folder, "remoteguard-baseline.json") : undefined;
    let cmp: ReturnType<typeof compare> | undefined;
    if (baselineFile && !flags["update-baseline"]) {
      try {
        if (!existsSync(baselineFile)) throw new Error("no such file. Create it with --update-baseline");
        cmp = compare(readBaseline(baselineFile), all.findings);
        // files that were not looked at can't be called fixed
        if (typeof flags.changed === "string") cmp.fixed = [];
      } catch (e) {
        io.err(`Could not read the baseline ${baselineFile}: ${(e as Error).message}`);
        return 2;
      }
    }
    if (flags["update-baseline"]) {
      if (typeof flags.changed === "string") {
        io.err("--update-baseline needs the whole project: leave out --changed.");
        return 2;
      }
      writeFileSync(baselineFile!, JSON.stringify(makeBaseline(all.findings), null, 2) + "\n");
      io.err(`remoteguard: wrote ${all.findings.length} finding(s) to ${baselineFile}. Later scans with --baseline only fail on new ones.`);
    }

    if (typeof flags.sarif === "string") {
      const root = spawnSync("git", ["-C", folder, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
      const base = root.status === 0 ? root.stdout.trim() : resolve(folder);
      const disk = new Map(scripts.map((s) => [s.path, s.disk!]));
      writeFileSync(flags.sarif, toSarif(all.findings, version, (f) => {
        const file = disk.get(f.file ?? f.path);
        return file && relative(base, file).split(sep).join("/");
      }));
      io.err(`remoteguard: wrote ${flags.sarif}`);
    }

    const rank = (s: Severity) => SEVERITY_RANK[s];
    const shown = findings.filter((f) => rank(f.severity) >= rank(minSev));
    const counted = flags["update-baseline"] ? [] : cmp ? cmp.new : all.findings;
    const failing = counted.filter((f) => rank(f.severity) >= rank(failOn));
    const ignoredNote = ignored.length ? `${ignored.length} finding(s) ignored by the project: ${ignored.slice(0, 20).map((i) => `${i.rule} in ${i.path} (${i.reason})`).join("; ")}${ignored.length > 20 ? "; ..." : ""}` : "";
    const cmpNote = cmp ? `Compared with ${basename(baselineFile!)}: ${cmp.new.length} new, ${cmp.fixed.length} fixed, ${cmp.remaining.length} remaining.` : "";
    if (flags.json) {
      io.out(JSON.stringify({
        scripts_scanned: r.scripts_scanned,
        handlers: r.handlers,
        ...standardize(findings, { compact: !!flags.compact, min_severity: minSev }),
        ...(ignored.length ? { ignored } : {}),
        ...(cmp ? { baseline: { new: cmp.new.map((f) => f.id), fixed: cmp.fixed, remaining: cmp.remaining.map((f) => f.id) } } : {}),
      }, null, 2));
    } else {
      const fresh = cmp && new Set(cmp.new.map((f) => `${f.rule}|${f.file ?? f.path}|${f.line}|${f.param ?? ""}`));
      io.out(
        writeReport(fresh ? shown.filter((f) => fresh.has(`${f.rule}|${f.file ?? f.remote}|${f.line}|${f.param ?? ""}`)) : shown, {
          title: cmp ? "RemoteGuard scan: new findings" : "RemoteGuard scan",
          place: `${folder} (${r.scripts_scanned} script${r.scripts_scanned === 1 ? "" : "s"}, ${r.handlers.length} remote handler${r.handlers.length === 1 ? "" : "s"})`,
          notes: ["Static analysis of files on disk. Attacks listed under a finding were generated but not run: confirm them in a Studio playtest with the MCP server.", cmpNote, ignoredNote].filter(Boolean).join("\n\n"),
        }).trimEnd(),
      );
    }
    if (shown.length < findings.length) io.err(`remoteguard: ${findings.length - shown.length} finding(s) below ${minSev} are hidden (--min-severity info shows them).`);
    if (cmpNote) io.err(`remoteguard: ${cmpNote}`);
    if (failing.length) io.err(`remoteguard: ${failing.length} ${cmp ? "new " : ""}finding(s) at ${failOn} or above. Exit code 1.`);
    return failing.length ? 1 : 0;
  }

  io.err(`Unknown command: ${cmd}\n\n${USAGE}`);
  return 2;
}
