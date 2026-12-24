import type { Finding, Severity } from "../types.js";
import { SEVERITY_RANK, sortFindings } from "../types.js";
import { withImpact } from "../audit/impact.js";

/** One script, from the Studio inventory (inventory_luau) or from disk (CLI). */
export interface ScriptInput {
  /** Instance path (e.g. ReplicatedStorage.Shared.Config) or file path. */
  path: string;
  source: string;
  /** Script | LocalScript | ModuleScript. Guessed from the path when missing. */
  class?: string;
  run_context?: string;
  /** File on disk, when scanned from a folder. */
  disk?: string;
  /** On disk but in no folder the Rojo project maps, so it never reaches the game (test harness, build tool). */
  outside_project?: boolean;
  /** Number of ancestors (from the inventory). */
  depth?: number;
  /** Number of Model/Tool/Accessory ancestors (from the inventory). */
  inside_models?: number;
}

export const CLIENT_VISIBLE = ["ReplicatedStorage", "ReplicatedFirst", "Workspace", "StarterGui", "StarterPlayer", "StarterPack", "Lighting", "Chat", "SoundService", "Teams"];

export function serviceOf(path: string): string | undefined {
  const head = path.replace(/^game\./, "").split(/[./\\]/)[0];
  return head || undefined;
}

export function classOf(s: ScriptInput): string {
  if (s.class) return s.class;
  if (/\.client\.luau?$/i.test(s.path)) return "LocalScript";
  if (/\.server\.luau?$/i.test(s.path)) return "Script";
  return "ModuleScript";
}

/**
 * Can an exploiter read this script's source? ModuleScripts and LocalScripts in replicated containers are sent to
 * every client (and can be decompiled). Server Scripts never replicate their source, even in Workspace.
 */
export function clientReadable(s: ScriptInput): boolean {
  const cls = classOf(s);
  const svc = serviceOf(s.path);
  if (cls === "LocalScript") return true;
  if (cls === "Script") return s.run_context === "Client";
  return !!svc && CLIENT_VISIBLE.includes(svc);
}

const LIBRARY = /(?:^|[./\\])(?:_Index|node_modules|Packages|ServerPackages|DevPackages|roblox_packages|ThirdParty|Vendor|vendor|Knit|KnitServer|KnitClient|Aero|Cmdr|Matter|Roact|React|ReactRoblox|Rodux|Fusion|Plasma|TestEZ|Promise|Signal|GoodSignal|Trove|Maid|Janitor|ProfileService|ProfileStore|DataStore2|MockDataStore\w*|MockProfileStore|Lyra|Suphi\w*|GameAnalytics\w*|HDAdmin\w*|Adonis\w*|ByteNet|BridgeNet2?|Red|Warp|ZonePlus|TopbarPlus|FastCast\w*|Postie|Iris|Rayfield|Satchel|Packet)(?=[./\\]|$)/;

/**
 * Well-known open-source libraries that ship inside many games (Knit, ProfileStore, Cmdr, Packages/...). Their code is
 * not the game's own, so design checks (DataStore habits, server logic placement, remote validation) skip it.
 * The backdoor and secret scans still read it.
 */
export function isLibrary(path: string): boolean {
  // AeroGameFramework keeps the game's own services inside its folder
  return LIBRARY.test(path.replace(/\.luau?$/i, "").replace(/(^|[./\\])Aero[./\\](?=(?:Services|Shared|Modules|Client|Server)[./\\])/, "$1"));
}

/** Code that only runs on players' devices: LocalScripts, and ModuleScripts in client-only containers. */
export function clientOnly(s: ScriptInput): boolean {
  const cls = classOf(s);
  if (cls === "LocalScript" || s.run_context === "Client") return true;
  if (cls === "Script") return false;
  if (/(?:^|[./\\])Client(?:Sided|Side|Object|Script)\w*(?=[./\\]|$)/.test(s.path)) return true;
  const svc = serviceOf(s.path) ?? "";
  if (["StarterPlayer", "StarterGui", "StarterPack", "ReplicatedFirst"].includes(svc)) return true;
  return /(?:^|[/\\])(?:client|StarterPlayer|StarterPlayerScripts|StarterGui|ReplicatedFirst)[/\\]/i.test(s.path);
}

export function lineAtIndex(text: string, idx: number): number {
  let n = 1;
  for (let i = 0; i < idx && i < text.length; i++) if (text[i] === "\n") n++;
  return n;
}

export function lineText(text: string, line: number): string {
  return (text.split("\n")[line - 1] ?? "").trim();
}

export function clip(s: string, n = 160): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

export interface ScanResult {
  scripts_scanned: number;
  findings: Finding[];
  summary: Record<Severity, number>;
}

export function finish(findings: Finding[], scanned: number): ScanResult {
  const sorted = withImpact(sortFindings(findings));
  const summary: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of sorted) summary[f.severity]++;
  return { scripts_scanned: scanned, findings: sorted, summary };
}

export function atLeast(f: Finding, s: Severity): boolean {
  return SEVERITY_RANK[f.severity] >= SEVERITY_RANK[s];
}
