import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** `remoteguard-mcp init`: the Claude Code setup for a project on disk. */
export const HOOK_COMMAND = "npx -y remoteguard-mcp hook";

export function hookSettings(existing: Record<string, any> = {}): Record<string, any> {
  const out = structuredClone(existing);
  out.hooks ??= {};
  const list: any[] = (out.hooks.PostToolUse ??= []);
  if (!JSON.stringify(list).includes("remoteguard-mcp hook")) {
    list.push({ matcher: "Edit|MultiEdit|Write", hooks: [{ type: "command", command: HOOK_COMMAND }] });
  }
  return out;
}

export function mcpSettings(existing: Record<string, any> = {}): Record<string, any> {
  const out = structuredClone(existing);
  out.mcpServers ??= {};
  out.mcpServers.remoteguard ??= { command: "npx", args: ["-y", "remoteguard-mcp"] };
  return out;
}

/** The project a file belongs to: the nearest folder above it with a Rojo project, remoteguard.json or .git. */
export function projectRoot(file: string): string {
  const start = dirname(resolve(file));
  for (let dir = start; ; dir = dirname(dir)) {
    if (["default.project.json", "remoteguard.json", ".git"].some((f) => existsSync(join(dir, f)))) return dir;
    if (dirname(dir) === dir) return start;
  }
}

/** The edited file from a PostToolUse event, if it is a Luau file. */
export function editedFile(stdin: string): string | undefined {
  try {
    const e = JSON.parse(stdin);
    const file = e?.tool_input?.file_path;
    if (typeof file !== "string" || !/\.luau?$/i.test(file)) return undefined;
    return resolve(typeof e.cwd === "string" ? e.cwd : ".", file);
  } catch {
    return undefined;
  }
}
