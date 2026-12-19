import { readFileSync } from "node:fs";

/** The Luau security modules shipped with RemoteGuard (in /modules). */
export const MODULES = {
  RemoteValidator: "Type, range, NaN/inf, string length, ownership and distance checks for values sent by clients.",
  RateLimiter: "Per-player token bucket. Drops requests over the limit; never kicks or bans.",
  SafeDataStore: "UpdateAsync with pcall, retries with backoff, and a BindToClose save helper.",
  SafeText: "TextService filtering for player-written text others can see (pet names, signs, nametags). Returns nil instead of raw text when filtering fails.",
  MovementGuard: "Server-side speed, fly, teleport and noclip checks that set players back to their last good position. Never kicks.",
} as const;

export type ModuleName = keyof typeof MODULES;
export const MODULE_NAMES = Object.keys(MODULES) as ModuleName[];

/** Where suggest_fix expects the modules to live. */
export const MODULE_FOLDER = `game:GetService("ServerScriptService").RemoteGuard`;

export function requireLine(name: ModuleName): string {
  return `local ${name} = require(${MODULE_FOLDER}.${name})`;
}

export function moduleSource(name: string): string {
  if (!(name in MODULES)) throw new Error(`Unknown module ${name}. Known: ${MODULE_NAMES.join(", ")}`);
  return readFileSync(new URL(`../modules/${name}.luau`, import.meta.url), "utf8");
}

export const MODULE_INSTALL =
  "Create a Folder named RemoteGuard in ServerScriptService and add each module as a ModuleScript with the same name " +
  "(Rojo: put the .luau files in a RemoteGuard folder that syncs to ServerScriptService). Get the source from the " +
  "remoteguard://modules/<Name>.luau resource, or run `npx remoteguard-mcp module <Name>`.";
