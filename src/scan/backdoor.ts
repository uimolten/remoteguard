import { lex } from "../luau/lex.js";
import type { Finding, Severity } from "../types.js";
import { classOf, clip, finish, lineAtIndex, lineText, type ScanResult, type ScriptInput } from "./scripts.js";

/**
 * Pattern-based backdoor scan (free-model style). No list of "known bad" asset ids: everything here is a code or
 * placement pattern that legitimate game code almost never needs.
 */

/** Names of non-script Roblox objects that backdoor scripts hide behind. */
const DISGUISE = /^(Weld|WeldConstraint|Motor6D|Fire|Smoke|Sparkles|Sound|Decal|Texture|Mesh|SpecialMesh|Handle|Part|Animation|ThumbnailCamera|Camera|Attachment|Light|PointLight|SpotLight|Configuration|Value|StringValue|IntValue|ObjectValue|Lighting|Players|Workspace|Humanoid|Script\s+|\s+|)$/;
const MODEL_SERVICES = new Set(["Workspace", "Lighting", "ReplicatedStorage", "ServerStorage", "StarterPack"]);

interface Hit {
  rule: string;
  severity: Severity;
  title: string;
  detail: string;
  index: number;
  fix: string;
}

function codeHits(src: string): Hit[] {
  const { clean, masked } = lex(src);
  const hits: Hit[] = [];
  let m: RegExpExecArray | null;

  // require(<number>) loads a module by asset id from the website at runtime
  const req = /\brequire\s*\(\s*(\d{5,}|0[xX][0-9a-fA-F]{4,}|tonumber\s*\(|[\d\s+\-*/%().]{8,}\))/g;
  while ((m = req.exec(clean))) {
    // `local ZonePlus = require(4664437268)`: a plain id kept in a named local is how published libraries are loaded.
    // It has the same risk (the owner can change the code), but it isn't hidden.
    const library = /^\s*local\s+[A-Za-z_]\w{3,}\s*=\s*$/.test(clean.slice(clean.lastIndexOf("\n", m.index) + 1, m.index)) && /^\d+$/.test(m[1]) &&
      /^require\s*\(\s*\d+\s*\)\s*(?:\n|$|;)/.test(clean.slice(m.index));
    hits.push({
      rule: "BACKDOOR_REQUIRE_ASSET_ID", severity: library ? "high" : "critical", index: m.index,
      title: "require() of a numeric asset id",
      detail: "Loads a ModuleScript from the Roblox website by asset id when the game runs. Its code can change at any time and is not in your place. This is the most common free-model backdoor.",
      fix: "Delete the line (and the script if it came from a free model). If you really use a published module, copy its source into your game instead.",
    });
  }
  // require(variable) where the variable holds a big number
  const numVar = new Map<string, number>();
  // a big number literal, or a number built at runtime (tonumber("38" .. "21..."), 0x..., arithmetic)
  for (const v of clean.matchAll(/local\s+([A-Za-z_]\w*)\s*=\s*(\d{5,}\b|0[xX][0-9a-fA-F]{4,}|tonumber\s*\(|[\d\s+\-*/%().]{8,}$)/gm)) numVar.set(v[1], v.index ?? 0);
  for (const v of clean.matchAll(/\brequire\s*\(\s*([A-Za-z_]\w*)\s*\)/g)) {
    if (numVar.has(v[1])) {
      hits.push({
        rule: "BACKDOOR_REQUIRE_ASSET_ID", severity: "critical", index: v.index ?? 0,
        title: `require(${v[1]}) where ${v[1]} is an asset id`,
        detail: "Loads a ModuleScript from the website by id (the id is stored in a variable to hide it).",
        fix: "Delete it. Copy any module you trust into the game instead of requiring it by id.",
      });
    }
  }
  // loadstring(...) or an alias of it (local run = loadstring / load = loadstring)
  const ls = /\bloadstring\b(?!\s*Enabled)/g;
  while ((m = ls.exec(masked))) {
    const remoteFed = /HttpGet|GetAsync|RequestAsync|OnServerEvent|OnServerInvoke/.test(clean);
    hits.push({
      rule: "BACKDOOR_LOADSTRING", severity: remoteFed ? "critical" : "high", index: m.index,
      title: remoteFed ? "loadstring() on code from the web or a client" : "loadstring() in game code",
      detail: remoteFed
        ? "This script compiles and runs text it gets from an HTTP request or a remote. Whoever controls that text controls your server."
        : "loadstring compiles text into code at runtime. Backdoors use it to run hidden or downloaded payloads; normal game code rarely needs it.",
      fix: "Remove it and leave ServerScriptService.LoadStringEnabled off.",
    });
  }
  const fenv = /\b(getfenv|setfenv)\s*\(/g;
  while ((m = fenv.exec(masked))) {
    hits.push({
      rule: "BACKDOOR_FENV", severity: "high", index: m.index,
      title: `${m[1]}() call`,
      detail: `${m[1]} reads or replaces a function's environment. It is deprecated, and obfuscated backdoors use it to reach require/loadstring without writing those words.`,
      fix: "Remove it. If it came from a free model, delete the model's scripts.",
    });
  }
  const insert = /\b(?:LoadAsset|GetObjects)\s*\(\s*["']?(?:rbxassetid:\/\/)?\d{5,}/g;
  while ((m = insert.exec(clean))) {
    hits.push({
      rule: "BACKDOOR_INSERT_ASSET", severity: "high", index: m.index,
      title: "Loads a model by asset id at runtime",
      detail: "InsertService:LoadAsset / GetObjects pulls a model from the website while the game runs. Its scripts run in your game and can change without you knowing.",
      fix: "Insert the model in Studio, review it, and save it in the place instead.",
    });
  }
  // obfuscation: long escaped / encoded strings, string.char with many numbers
  for (const s of clean.matchAll(/(["'])((?:\\.|(?!\1).)*)\1|\[(=*)\[([\s\S]*?)\]\3\]/g)) {
    const body = s[2] ?? s[4] ?? "";
    const escapes = (body.match(/\\(?:\d{1,3}|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\})/g) ?? []).length;
    const b64 = body.length >= 400 && /^[A-Za-z0-9+/=_-]+$/.test(body);
    if (escapes >= 40 || b64) {
      hits.push({
        rule: "BACKDOOR_OBFUSCATED", severity: "high", index: s.index ?? 0,
        title: escapes >= 40 ? `Byte-escaped string (${escapes} escapes)` : `Long encoded string (${body.length} chars)`,
        detail: "A long string made of byte escapes or base64-like text. Backdoors hide require ids, URLs and code this way.",
        fix: "Decode it to see what it is. If you can't explain it, delete the script.",
      });
    }
  }
  for (const c of clean.matchAll(/string\.char\s*\(([^)]*)\)/g)) {
    const nums = (c[1].match(/\d+/g) ?? []).length;
    if (nums >= 20) {
      hits.push({
        rule: "BACKDOOR_OBFUSCATED", severity: "high", index: c.index ?? 0,
        title: `string.char with ${nums} byte values`,
        detail: "Builds text from many byte values, a common way to hide code or ids from people reading the script.",
        fix: "Decode it. If you can't explain it, delete the script.",
      });
    }
  }
  return hits;
}

export function scanBackdoors(scripts: ScriptInput[]): ScanResult {
  const findings: Finding[] = [];
  /** Server scripts deep inside models, grouped by the outermost model: one "look at this" per model. */
  const buried = new Map<string, string[]>();
  for (const s of scripts) {
    const hits = codeHits(s.source ?? "");
    const segs = s.path.replace(/^game\./, "").split(".");
    const name = segs[segs.length - 1] ?? "";
    const svc = segs[0];
    const depth = s.depth ?? segs.length - 1;
    const inModels = s.inside_models ?? (MODEL_SERVICES.has(svc) && depth >= 2 ? 1 : 0);
    const cls = classOf(s);
    const disguised = cls !== "ModuleScript" && segs.length > 1 && DISGUISE.test(name);
    // without the inventory's model count, folders look like models: only trust the path in Workspace
    const deep = depth >= 4 && MODEL_SERVICES.has(svc) && (s.inside_models !== undefined ? inModels >= 1 : svc === "Workspace");

    for (const h of hits) {
      const line = lineAtIndex(s.source, h.index);
      findings.push({
        rule: h.rule, severity: h.severity, title: h.title, detail: h.detail, fix: h.fix,
        remote: s.path, file: s.path, line, evidence: clip(lineText(s.source, line)), source: "static",
      });
    }
    if (deep && !disguised && !hits.length) {
      // a deep script on its own is common in legit models (vehicles, doors), and a ModuleScript only runs if required
      if (cls === "Script") {
        const top = segs.slice(0, 2).join(".");
        buried.set(top, [...(buried.get(top) ?? []), s.path]);
      }
    } else if (disguised || deep) {
      const severity: Severity = hits.length ? "critical" : disguised ? "high" : "low";
      findings.push({
        rule: "BACKDOOR_HIDDEN_SCRIPT", severity,
        title: disguised ? `${cls} disguised as "${name.trim() || "(blank name)"}"` : `${cls} buried ${depth} levels deep inside a model`,
        detail:
          (disguised
            ? `A ${cls} named like a non-script object ("${name}") hides in ${svc}. Free-model backdoors name themselves Weld, Fire, ThumbnailCamera and similar so you don't notice them.`
            : `A ${cls} sits ${depth} levels deep inside a model in ${svc}, where free-model backdoors usually hide.`) +
          (hits.length ? " It also contains backdoor patterns (see the other findings for this script)." : " Check that you know what it does."),
        fix: "Open it and read it. Delete scripts you didn't write and can't explain, especially in free models.",
        remote: s.path, file: s.path, line: 1, source: "static",
      });
    }
  }
  for (const [top, paths] of buried) {
    findings.push({
      rule: "BACKDOOR_HIDDEN_SCRIPT", severity: "low",
      title: paths.length === 1 ? `Script buried deep inside ${top}` : `${paths.length} Scripts buried deep inside ${top}`,
      detail: `${paths.slice(0, 10).join(", ")}${paths.length > 10 ? `, and ${paths.length - 10} more` : ""}. No backdoor pattern was found in them, but free-model backdoors usually hide this deep.`,
      fix: "Skim them once. Delete scripts you didn't write and can't explain, especially in free models.",
      remote: paths[0], file: paths[0], line: 1, source: "static",
    });
  }
  return finish(findings, scripts.length);
}
