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
    case "CLIENT_CHOSEN_MEMBER":
      return /function/.test(f.title)
        ? `An exploiter could send the name of any function in that table as ${P(f)} and the server would run it.`
        : `An exploiter could send "Coins", "Level" or any other field name as ${P(f)} and change it.`;
    case "CHECK_THEN_WAIT":
      return "An exploiter could fire this many times in the same moment. Every call passes the check before the first one pays, so they get many rewards for one price.";
    case "PURCHASE_SIGNAL_TRUSTED":
      return "An exploiter could tell the server they bought something without paying any Robux, and get it for free.";
    case "PASS_TRIAL_SAVED":
      return "If you enable free trials for the pass, players could start a trial, collect the permanent reward, and keep it for free.";
    case "INVOKE_CLIENT":
      return "An exploiter could simply never answer. The part of your server that asked them waits forever: a round that never starts, a trade that never ends.";
    case "TELEPORT_DATA_TRUSTED":
      return "A player could spend their coins, rejoin with the old teleport data, and have them all back.";
    case "SERVER_WALKSPEED_CHECK":
      return "Speed hackers are never caught: their changed WalkSpeed only exists on their own client, so this check always sees the normal value.";
    case "ADMIN_BY_NAME":
      return f.severity === "high"
        ? "Anyone could copy your display name and get your admin powers."
        : "If this person changes their username, the check stops working for them.";
    case "SHARED_DEFAULT_TABLE":
      return "New players share one save table: when one earns or spends coins, it happens to all of them.";
    case "TOOL_TOUCH_DAMAGE":
      return "An exploiter could hit players your weapon should not reach, or everyone nearby at once (reach, kill aura).";
    case "DS_LOAD_FAIL_SAVES_DEFAULTS":
      return "No exploiter needed: the next Roblox DataStore outage could wipe the progress of everyone who joins during it.";
    case "DS_UPDATE_IGNORES_OLD":
      return "A server with old data can overwrite newer progress, which loses items or brings back ones that were already traded away.";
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
    case "MISSING_DISTANCE_CHECK":
      return `An exploiter could ${/damag|hit/i.test(f.detail) ? "hit or kill players anywhere on the map (a \"kill aura\")" : "use this from across the map"} by passing a far-away ${P(f)}.`;
    case "INTERACTION_NO_DISTANCE_CHECK":
      if (/\(Triggered\)/.test(f.title)) return "An exploiter who is close enough could skip the hold time and take this instantly, over and over.";
      return "An exploiter could trigger this from anywhere on the map (no need to walk to it), for example to farm a reward or hit things far away.";
    case "BACKDOOR_REQUIRE_ASSET_ID":
    case "BACKDOOR_LOADSTRING":
    case "BACKDOOR_FENV":
    case "BACKDOOR_INSERT_ASSET":
    case "BACKDOOR_OBFUSCATED":
      return "Whoever made this code (often a free model) could take over your game while it runs: give themselves admin, show ads or inappropriate content, or wreck servers. That can get your game moderated.";
    case "BACKDOOR_HIDDEN_SCRIPT":
      return "A script is hiding where you wouldn't look. Free-model backdoors do this so they can run unnoticed.";
    case "EXPOSED_WEBHOOK":
      return "Anyone who reads this script can spam or delete your Discord webhook (and Discord may ban it).";
    case "EXPOSED_SECRET":
      return "Anyone who reads this script can use your key: spend your quota, read or change your data in that service.";
    case "EXPOSED_ADMIN_LIST":
      return "Exploiters can see who your admins are, and any admin check done on the client can be skipped.";
    case "SERVER_LOGIC_CLIENT_VISIBLE":
      return "Exploiters can read this server code (DataStore keys, validation rules, admin checks) and use it to plan attacks.";
    case "DS_NO_PCALL":
      return "When Roblox's DataStores hiccup, this load or save just fails and players lose progress.";
    case "DS_SETASYNC_PLAYER_DATA":
      return "A player who rejoins quickly, or whose load failed, can have their newer progress overwritten with old or empty data.";
    case "DS_NO_BINDTOCLOSE":
      return "When a server shuts down, players in it can lose their latest progress and purchases.";
    case "DS_NO_SESSION_LOCK":
      return "Players could duplicate items: trade or spend them in one server, rejoin another that still has the old copy, and keep both.";
    case "TEXT_NOT_FILTERED":
      return "Players could write anything (slurs, scam links, personal info) where everyone sees it, and Roblox can take your game down until you add filtering.";
    case "CLIENT_SETS_POSITION":
      return "An exploiter could teleport anywhere: skip obby stages, walk into VIP or locked rooms, reach other players' bases, or go outside the map.";
    case "CLIENT_TO_HTTP":
      return /URL/.test(f.title) ? "An exploiter could make your game servers send web requests wherever they like, using your keys and your game's name." : "An exploiter could spam your webhook or web service until it is rate-limited or deleted, posting whatever they want under your game's name.";
    case "CLIENT_SIDE_GATE":
      return "Exploiters skip this check completely: they edit or delete the LocalScript (or walk through the door that only disappears on their screen) and get the paid or admin-only thing for free.";
    case "CLIENT_SIDE_ANTICHEAT":
      return "Exploiters delete or disable this LocalScript first, so it never catches them. Only checks on the server can't be removed.";
    case "CLIENT_ONLY_CHANGE":
      return "This only changes things on this one player's screen. The server never sees it, so it doesn't save, other players don't see it, and an AI-written \"fix\" that sends the value to the server is how money exploits start.";
    default:
      return f.detail;
  }
}

/** Fill in `impact` on findings that don't have one. */
export function withImpact<T extends Finding>(findings: T[]): T[] {
  return findings.map((f) => (f.impact ? f : { ...f, impact: impactFor(f) }));
}
