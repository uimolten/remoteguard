import { readFileSync } from "node:fs";
import type { ModuleName } from "./modules.js";

/** Complete, secure server handlers to start from, one per common kind of remote (in /modules/templates). */
export const TEMPLATES = {
  buy: "Buy an item: the client sends an item id, the server owns the price and checks the balance.",
  sell: "Sell items: the server checks the player has that many and decides the payout.",
  claim: "Claim a timed reward (daily, chest): the client sends nothing, the server keeps the time.",
  equip: "Equip something the player owns: ownership is checked on the server.",
  damage: "Melee attack: the server decides damage and checks reach, cooldown and that both are alive.",
  teleport: "Go to a checkpoint: the client sends an id, never a position.",
  player_text: "Text others can see (pet names, signs): length-checked and filtered on the server.",
} as const;

export type TemplateKind = keyof typeof TEMPLATES;
export const TEMPLATE_KINDS = Object.keys(TEMPLATES) as TemplateKind[];

export function template(kind: string): { code: string; modules_needed: ModuleName[] } {
  if (!Object.hasOwn(TEMPLATES, kind)) throw new Error(`Unknown template ${kind}. Known: ${TEMPLATE_KINDS.join(", ")}`);
  const code = readFileSync(new URL(`../modules/templates/${kind}.luau`, import.meta.url), "utf8");
  const modules_needed: ModuleName[] = ["RemoteValidator", "RateLimiter"];
  if (/RemoteGuard\.SafeText/.test(code)) modules_needed.push("SafeText");
  return { code, modules_needed };
}
