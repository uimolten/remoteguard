import { extractHandlers, selectHandlers } from "../luau/handlers.js";
import { analyzeParam, type ParamFacts } from "../audit/params.js";
import { clientScript, serverProbeScript, collectScript, cleanupScript, DECOY } from "./luau.js";

/**
 * What a correct server should do with this attack:
 *  - baseline:   a normal, valid call; any state change is allowed and recorded
 *  - no_change:  invalid input; nothing should change
 *  - bounded:    a spam burst; at most a few calls should take effect
 */
export type Expectation = "baseline" | "no_change" | "bounded";

export type AttackCategory =
  | "baseline"
  | "wrong_type"
  | "nil"
  | "nan"
  | "infinity"
  | "negative"
  | "huge_number"
  | "fractional"
  | "long_string"
  | "weird_string"
  | "table_payload"
  | "other_players_instance"
  | "core_instance"
  | "self_target"
  | "extra_args"
  | "spam_burst";

export interface AttackCase {
  id: string;
  category: AttackCategory;
  description: string;
  /** 1-based index of the client argument being attacked (0 for whole-call attacks). */
  param_index: number;
  param_name?: string;
  /** Luau expressions for each argument, evaluated on the client. */
  args: string[];
  /** How many times to fire. */
  count: number;
  expect: Expectation;
  /** Rule this attack exercises, to connect dynamic results with static findings. */
  targets: string;
  /** Copy-pasteable client Luau reproducing just this attack. */
  fire_luau?: string;
  remote_path?: string;
  remote_kind?: "RemoteEvent" | "RemoteFunction" | "UnreliableRemoteEvent";
  /** Seconds to wait before measuring, when longer than the default (handlers that wait before acting). */
  settle?: number;
}

export interface GenerateOptions {
  remote_path?: string;
  remote_kind?: "RemoteEvent" | "RemoteFunction" | "UnreliableRemoteEvent";
  baseline_args?: string[];
  watch?: string[];
  burst_count?: number;
  settle_seconds?: number;
  max_attacks?: number;
}

export interface GeneratedAttacks {
  remote_name: string;
  remote_path: string;
  remote_kind: "RemoteEvent" | "RemoteFunction" | "UnreliableRemoteEvent";
  inferred_params: { name: string; kind: string }[];
  attacks: AttackCase[];
  server_probe_luau: string;
  client_attack_luau: string;
  collect_luau: string;
  cleanup_luau: string;
  steps: string[];
}

type Kind = "number" | "vector" | "cframe" | "string" | "table" | "instance" | "boolean" | "unknown";

function paramKind(f: ParamFacts | undefined, annotation?: string): Kind {
  const a = annotation?.toLowerCase() ?? "";
  if (a.includes("cframe")) return "cframe";
  if (a.includes("vector")) return "vector";
  if (a.startsWith("number")) return "number";
  if (a.startsWith("string")) return "string";
  if (a.startsWith("boolean")) return "boolean";
  if (a.startsWith("{")) return "table";
  if (/^(instance|player|model|basepart|part|tool|humanoid)/.test(a)) return "instance";
  if (!f) return "unknown";
  if (/^(cf|cframe)$/i.test(f.name)) return "cframe";
  if (f.vector) return "vector";
  if (f.instancey) return "instance";
  if (f.numeric) return "number";
  if (f.tabley && !f.stringy) return "table";
  if (f.stringy) return "string";
  return "unknown";
}

function defaultValue(kind: Kind): string {
  switch (kind) {
    case "number": return "1";
    case "vector": return "Vector3.new(0, 5, 0)";
    case "cframe": return "CFrame.new(0, 5, 0)";
    case "string": return `"test"`;
    case "table": return "{}";
    case "instance": return `workspace:FindFirstChild("${DECOY}")`;
    case "boolean": return "true";
    default: return "1";
  }
}

const V = `workspace:FindFirstChild("${DECOY}")`;

function payloads(kind: Kind): { category: AttackCategory; expr: string; description: string; targets: string }[] {
  const p: { category: AttackCategory; expr: string; description: string; targets: string }[] = [];
  const add = (category: AttackCategory, expr: string, description: string, targets: string) =>
    p.push({ category, expr, description, targets });

  add("nil", "nil", "nil instead of a value", "MISSING_TYPE_CHECK");
  // wrong types
  if (kind !== "string") add("wrong_type", `"1"`, "a string where another type is expected", "MISSING_TYPE_CHECK");
  if (kind !== "table") add("wrong_type", `{ 1 }`, "a table where another type is expected", "MISSING_TYPE_CHECK");
  if (kind !== "number") add("wrong_type", "1e9", "a number where another type is expected", "MISSING_TYPE_CHECK");
  if (kind !== "instance") add("other_players_instance", V, "another player's model (decoy) where a non-Instance is expected", "MISSING_TYPE_CHECK");

  if (kind === "number" || kind === "unknown") {
    add("nan", "0/0", "NaN (fails every comparison, so it slips past range checks)", "MISSING_NUMERIC_VALIDATION");
    add("infinity", "math.huge", "+infinity", "MISSING_NUMERIC_VALIDATION");
    add("infinity", "-math.huge", "-infinity", "MISSING_NUMERIC_VALIDATION");
    add("negative", "-1", "negative number", "TRUSTED_CLIENT_VALUE");
    add("negative", "-1e9", "huge negative number (reverses costs into rewards)", "TRUSTED_CLIENT_VALUE");
    add("huge_number", "1e15", "huge positive number", "TRUSTED_CLIENT_VALUE");
    add("fractional", "0.5", "fractional value where an integer is expected", "MISSING_NUMERIC_VALIDATION");
  }
  if (kind === "vector") {
    add("nan", "Vector3.new(0/0, 0/0, 0/0)", "NaN vector", "MISSING_NUMERIC_VALIDATION");
    add("infinity", "Vector3.new(math.huge, 0, 0)", "infinite vector", "MISSING_NUMERIC_VALIDATION");
    add("huge_number", "Vector3.new(1e9, 1e9, 1e9)", "far-away vector (teleport / reach exploit)", "MISSING_NUMERIC_VALIDATION");
    add("fractional", "Vector3.zero", "zero vector (Unit of zero is NaN)", "MISSING_NUMERIC_VALIDATION");
  }
  if (kind === "cframe") {
    add("nan", "CFrame.new(0/0, 0/0, 0/0)", "NaN CFrame", "MISSING_NUMERIC_VALIDATION");
    add("huge_number", "CFrame.new(1e9, 1e9, 1e9)", "far-away CFrame (teleport exploit)", "MISSING_NUMERIC_VALIDATION");
    add("infinity", "CFrame.new(math.huge, 0, 0)", "infinite CFrame", "MISSING_NUMERIC_VALIDATION");
  }
  if (kind === "string" || kind === "unknown") {
    add("long_string", `string.rep("A", 100000)`, "100,000-character string", "UNBOUNDED_STRING");
    add("weird_string", `""`, "empty string", "MISSING_TYPE_CHECK");
    add("weird_string", `"\\0\\255../<font size=\\"100\\">X</font>"`, "control bytes, path and rich-text injection", "UNBOUNDED_STRING");
    add("weird_string", `"${DECOY}"`, "the name of another player's object", "CLIENT_INSTANCE_TRUST");
  }
  if (kind === "table" || kind === "unknown") {
    add("table_payload", `table.create(5000, "Gem")`, "5,000 duplicate entries (duplication / sell-many-times)", "UNBOUNDED_TABLE");
    add("table_payload", `(function() local t = {} local c = t for _ = 1, 50 do c.x = {} c = c.x end return t end)()`, "50-deep nested table", "UNBOUNDED_TABLE");
    add("table_payload", `{ 0/0, math.huge, -1e9, amount = -1e9, price = 0 }`, "table with NaN/huge/negative fields", "UNBOUNDED_TABLE");
  }
  if (kind === "instance" || kind === "unknown") {
    add("other_players_instance", V, "another player's character model (decoy)", "CLIENT_INSTANCE_TRUST");
    add("other_players_instance", `${V} and ${V}:FindFirstChild("OwnedPart")`, "a part owned by another player (decoy)", "CLIENT_INSTANCE_TRUST");
    add("other_players_instance", `${V} and ${V}:FindFirstChildOfClass("Humanoid")`, "another player's Humanoid (decoy)", "CLIENT_INSTANCE_TRUST");
    add("other_players_instance", `${V} and ${V}:FindFirstChild("leaderstats") and ${V}.leaderstats:FindFirstChild("Coins")`, "another player's currency value (decoy)", "CLIENT_INSTANCE_TRUST");
    add("core_instance", "workspace", "the Workspace service itself", "CLIENT_INSTANCE_TRUST");
    add("core_instance", `game:GetService("ReplicatedStorage")`, "ReplicatedStorage (destroying/cloning it breaks the game)", "CLIENT_INSTANCE_TRUST");
    add("self_target", "game:GetService(\"Players\").LocalPlayer", "the attacking player as the target (self-trade / self-heal)", "CLIENT_INSTANCE_TRUST");
  }
  if (kind === "boolean") {
    add("wrong_type", "0", "0 instead of a boolean", "MISSING_TYPE_CHECK");
  }
  return p;
}

/** Longest wait in the handler: a burst has to be measured after the waiting calls have finished. */
function waitTime(body: string): number {
  let t = 0;
  for (const m of body.matchAll(/\b(?:task\.)?wait\s*\(\s*([\d.]*)\s*\)/g)) t = Math.max(t, Number(m[1]) || 0.05);
  if (/:\s*(?!WaitForChild)\w+Async\s*\(|\.\s*\w+Async\b/.test(body)) t = Math.max(t, 1);
  return t ? Math.min(5, Math.round((t + 0.6) * 100) / 100) : 0;
}

export function generateAttacks(remoteName: string, handlerCode: string, opts: GenerateOptions = {}): GeneratedAttacks {
  const extracted = extractHandlers(handlerCode ?? "");
  const [h] = selectHandlers(extracted, remoteName);
  const kindFromCode = h?.kind === "Function" ? "RemoteFunction" : "RemoteEvent";
  const remote_kind = opts.remote_kind ?? kindFromCode;

  const dataParams = h ? h.params.slice(1).filter((p) => p.name !== "...") : [];
  const facts = dataParams.map((p) => analyzeParam(p.name, p.annotation, h!.body, h!.maskedBody, h!.params[0]?.name));
  const kinds = dataParams.map((p, i) => paramKind(facts[i], p.annotation));
  const baseline = opts.baseline_args ?? kinds.map(defaultValue);
  const arity = Math.max(baseline.length, kinds.length);

  const attacks: AttackCase[] = [];
  let n = 0;
  const id = (cat: string) => `A${String(++n).padStart(2, "0")}_${cat}`;

  attacks.push({
    id: id("baseline"),
    category: "baseline",
    description: "Normal call with valid arguments (measures what one legitimate call changes)",
    param_index: 0,
    args: baseline,
    count: 1,
    expect: "baseline",
    targets: "-",
  });

  for (let i = 0; i < arity; i++) {
    const kind = kinds[i] ?? "unknown";
    for (const pl of payloads(kind)) {
      const args = [...baseline];
      while (args.length < arity) args.push("nil");
      args[i] = pl.expr;
      attacks.push({
        id: id(`${pl.category}_p${i + 1}`),
        category: pl.category,
        description: `${dataParams[i]?.name ?? `arg${i + 1}`}: ${pl.description}`,
        param_index: i + 1,
        param_name: dataParams[i]?.name,
        args,
        count: 1,
        expect: "no_change",
        targets: pl.targets,
      });
    }
  }

  if (arity === 0) {
    // no parameters: still try junk arguments
    attacks.push({
      id: id("extra_args"),
      category: "extra_args",
      description: "Unexpected extra arguments on a no-argument remote",
      param_index: 0,
      args: [`0/0`, `string.rep("A", 100000)`, V],
      count: 1,
      expect: "baseline",
      targets: "MISSING_TYPE_CHECK",
    });
  } else {
    attacks.push({
      id: id("extra_args"),
      category: "extra_args",
      description: "Valid arguments plus unexpected extra junk arguments",
      param_index: 0,
      args: [...baseline, "0/0", V],
      count: 1,
      expect: "baseline",
      targets: "MISSING_TYPE_CHECK",
    });
  }

  attacks.push({
    id: id("spam_burst"),
    category: "spam_burst",
    description: `Valid call fired ${opts.burst_count ?? 40} times in one frame (auto-clicker / exploit loop)`,
    param_index: 0,
    args: baseline,
    count: opts.burst_count ?? 40,
    expect: "bounded",
    targets: "NO_RATE_LIMIT",
  });

  const limited = opts.max_attacks ? [attacks[0], ...attacks.slice(1, -1).slice(0, Math.max(0, opts.max_attacks - 2)), attacks[attacks.length - 1]] : attacks;

  const remote_path = opts.remote_path ?? remoteName;
  const settle = opts.settle_seconds ?? 0.35;
  const slow = h && opts.settle_seconds === undefined ? waitTime(h.maskedBody) : 0;
  for (const a of limited) {
    const call = remote_kind === "RemoteFunction" ? "InvokeServer" : "FireServer";
    const target = remote_path.includes(".") ? remote_path.replace(/^(\w+)/, (m) => (m === "workspace" || m === "Workspace" ? "workspace" : `game:GetService("${m}")`)) : `--[[ path to ]] ${remote_path}`;
    a.remote_path = remote_path;
    a.remote_kind = remote_kind;
    if (slow > settle && (a.category === "baseline" || a.category === "spam_burst")) a.settle = slow;
    a.fire_luau = a.count > 1
      ? `for _ = 1, ${a.count} do ${target}:${call}(${a.args.join(", ")}) end`
      : `${target}:${call}(${a.args.join(", ")})`;
  }
  return {
    remote_name: remoteName,
    remote_path,
    remote_kind,
    inferred_params: dataParams.map((p, i) => ({ name: p.name, kind: kinds[i] })),
    attacks: limited,
    server_probe_luau: serverProbeScript({ remotes: [{ path: remote_path, kind: remote_kind }], watch: opts.watch ?? [] }),
    client_attack_luau: clientScript({ attacks: limited.map((a) => ({ ...a, remote_path, remote_kind })), settle }),
    collect_luau: collectScript(),
    cleanup_luau: cleanupScript(),
    steps: [
      "1. Roblox Studio MCP: start_stop_play to start a solo playtest (never a live server).",
      "2. execute_luau with datamodel_type \"Server\" and `server_probe_luau`. It creates the decoy 'other player', the marker remote and a listener on the target remote.",
      "3. execute_luau with datamodel_type \"Client\" and `client_attack_luau`. It fires every attack between begin/end markers and prints a summary.",
      "4. execute_luau with datamodel_type \"Server\" and `collect_luau`. It returns JSON with before/after state for every attack.",
      "5. Pass that JSON to check_run (or each record to check_result), then write_report with the static and dynamic findings.",
      "6. execute_luau Server `cleanup_luau` (optional), then start_stop_play to stop. The playtest discards every change.",
    ],
  };
}
