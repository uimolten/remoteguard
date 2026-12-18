import type { Finding, Severity } from "../types.js";

/** What each severity means, in plain language. */
export const SEVERITY_MEANING: Record<Severity, string> = {
  critical: "An exploiter can do this today with a free exploit tool: give themselves currency or items, wreck other players' stuff, or run their own code on your server. Fix before you publish.",
  high: "An exploiter can break the rules of your game (go too fast, skip costs, crash the handler, lag the server) with a little effort. Fix soon.",
  medium: "A weakness that is not an exploit on its own, but makes one easier or breaks things for real players. Worth fixing.",
  low: "Probably fine, but double-check that the behaviour is what you intended.",
  info: "Just a note.",
};

const P = (f: Finding) => (f.param ? `\`${f.param}\`` : "a value");

/** Plain-language "what could an exploiter do" for one finding. */
export function impactFor(f: Finding): string {
  const ev = `${f.evidence ?? ""} ${f.title}`;
  const what =
    /TakeDamage|Health/.test(ev) ? "deal any amount of damage (or heal) by choosing" :
    /coin|cash|money|gold|gem|buck|credit|currency/i.test(ev) ? "give themselves unlimited coins by choosing" :
    "set your game's stats to anything they like by choosing";
  switch (f.rule) {
    case "TRUSTED_CLIENT_VALUE":
      return f.severity === "low"
        ? `Players choose ${P(f)} themselves within the limits you set. Make sure every allowed value is fair.`
        : `An exploiter could ${what} ${P(f)}: a huge, negative or NaN value goes straight into their stats.`;
    case "CLIENT_INSTANCE_TRUST":
      return `An exploiter could point ${P(f)} at something that isn't theirs (another player's character, plot, tool or a core part of the game) and the server would change or destroy it.`;
    case "MISSING_TYPE_CHECK":
      return `An exploiter could send the wrong kind of value for ${P(f)} (text, a table, nil, NaN). That can crash the handler halfway through, leaving things half-done, or slip past your checks.`;
    case "MISSING_NUMERIC_VALIDATION":
      return `An exploiter could send NaN, infinity or a huge number as ${P(f)}: think super speed, teleporting anywhere, or freezing the server with a giant loop.`;
    case "NO_RATE_LIMIT":
      return "An exploiter (or a simple auto-clicker) could fire this hundreds of times a second to farm rewards, spam other players or lag the server.";
    case "NO_STATE_CHECK":
      return "An exploiter could trigger this at the wrong moment: while dead, between rounds, from across the map, or for something they don't own yet.";
    case "MISSING_AFFORDABILITY_CHECK":
      return "Players could buy or upgrade things they can't afford. Their balance just goes negative, so it's effectively free.";
    case "UNBOUNDED_STRING":
      return `An exploiter could send a giant or unfiltered ${P(f)}: it can lag the server, bloat saves, or show other players text that Roblox requires you to filter.`;
    case "UNBOUNDED_TABLE":
      return `An exploiter could send a huge ${P(f)} or repeat the same entry many times, for example selling one item 100 times in a single call.`;
    case "CODE_EXECUTION":
      return "An exploiter could run any code they want on your server. That's full control of your game.";
    case "MISSING_PLAYER_PARAM":
      return "The handler reads the wrong argument (Roblox passes the Player first), so its checks don't do what you think and the real data is ignored.";
    case "CLIENT_DATASTORE_WRITE":
      return /key/i.test(f.title)
        ? `An exploiter could choose which save slot ${P(f)} points to and overwrite another player's saved data.`
        : `An exploiter could save any value they like as ${P(f)} (a million coins, a corrupted table) and it stays after they rejoin.`;
    case "RECEIPT_NO_PRODUCT_CHECK":
      return "Buying your cheapest developer product could grant the reward of your most expensive one, because the callback never checks which product was bought.";
    case "RECEIPT_PLAYER_NOT_VERIFIED":
      return "A purchase could be granted to the wrong player (or lost) because the buyer isn't looked up from the receipt.";
    case "RECEIPT_GRANTED_BEFORE_SAVE":
      return "Players could pay Robux and lose what they bought if the save fails or the server shuts down, because Roblox is told the purchase is done before it is saved.";
    case "RECEIPT_NO_PURCHASE_ID_CHECK":
      return "If Roblox retries a receipt, the same purchase could be granted twice.";
    default:
      return f.detail;
  }
}

/** Fill in `impact` on findings that don't have one. */
export function withImpact<T extends Finding>(findings: T[]): T[] {
  return findings.map((f) => (f.impact ? f : { ...f, impact: impactFor(f) }));
}
