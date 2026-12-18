# RemoteGuard

An MCP server that finds exploitable `RemoteEvent` and `RemoteFunction` handlers in Roblox games you own.

It does two things:

1. **Static audit.** It reads a server handler's Luau and reports what an exploiter can do with it: client-chosen prices, trusted Instances, NaN and infinity that slip past range checks, missing type checks and rate limits, unbounded strings and tables, `loadstring`.
2. **Playtest attacks.** It writes Luau that you, or the AI, run in a **Studio playtest** through the official [Roblox Studio MCP](https://create.roblox.com/docs/studio/mcp). A client script fires crafted arguments at the remote. A server probe snapshots player, victim and world state before and after each attack. `check_run` then judges each result, and `write_report` turns the findings into a Markdown report with severity, the exact attack and a fix.

This server never talks to Studio itself. It only analyses code and generates Luau. The AI client runs that Luau through the Studio MCP, so every attack happens inside a local playtest.

## Safety

- **Only test games you own**, and only in **Studio playtests**. Never point this at live servers or the live Roblox client. Automating the Roblox client or joining live servers breaks the Roblox Terms of Use.
- The probe, attack, collect and cleanup scripts refuse to run unless `RunService:IsStudio()` and `RunService:IsRunning()` are true. `discovery_luau` is read-only, refuses to run outside Studio, and also works in Edit mode.
- The tools are read-only: they analyse text and return Luau. Everything the probe creates (a decoy "other player", a marker remote, a results value, a stop signal) lives only in the playtest DataModel and is gone when the playtest stops. Nothing is written to your place.
- Some attacks (`1e15`, `math.huge`) can freeze a playtest when a game loops on a client-supplied count. That freeze is the finding, but save your work first.
- If Studio MCP calls get flaky after a Studio or Assistant plugin update, restart Studio.

## Install

Requires Node 20+.

### From npm

```powershell
claude mcp add --scope user remoteguard -- npx -y remoteguard-mcp
```

That's all: `npx` downloads and runs the latest version. Other MCP clients can use the same command (`npx -y remoteguard-mcp`) in their server config.

### From source

```powershell
git clone https://github.com/uimolten/remoteguard.git
cd remoteguard
npm install
npm run build
npm test
```

### Register with Claude Code

Inside this folder, `.mcp.json` already registers the server for the project. Claude Code asks you to approve it the first time you open the folder.

To make it available in every project, register it at user scope, replacing the path with your own:

```powershell
claude mcp add --scope user remoteguard -- node C:\path\to\remoteguard\dist\index.js
```

You also need the Roblox Studio MCP connected, with Studio open on the place you want to test.

## Tools

| Tool | What it does |
|---|---|
| `audit_remote(handler_code, remote_name)` | Static audit of the handler(s) for one remote. Returns findings with severity, evidence line, and a fix. |
| `generate_attacks(remote_name, handler_code, ...)` | Infers each argument's type and generates the attacks, plus `server_probe_luau`, `client_attack_luau`, `collect_luau` and `cleanup_luau`, with step-by-step instructions. |
| `check_result(before, after, attack, baseline_before?, baseline_after?, ignore_keys?)` | Judges one attack from two state snapshots. |
| `check_run(results_json, attacks?, ignore_keys?)` | Judges a whole run (the JSON `collect_luau` returns) against per-remote baselines. Returns verdicts and findings, each with the exact attack Luau. |
| `write_report(findings, title?, place?, notes?)` | Markdown report: summary table, then each issue with evidence, the attack and the fix. |
| `discovery_luau()` | Luau that lists every remote in the place and every script that handles `OnServerEvent` / `OnServerInvoke`. |

The playtest workflow, all through the Studio MCP:

1. `start_stop_play` to start a playtest.
2. `execute_luau` (Server) with `server_probe_luau`.
3. `execute_luau` (Client) with `client_attack_luau`.
4. `execute_luau` (Server) with `collect_luau`, then pass its output to `check_run`.
5. Pass the findings to `write_report`. Optionally run `cleanup_luau` (Server), then call `start_stop_play` to stop the playtest.

If the place needs a known starting state between attacks, add a `BindableFunction` named `ServerStorage.__RemoteGuardReset`. The probe calls it with `(player, "attack")` before every attack and `(player, "remote")` between remotes.

## Example conversation

> **You:** Audit the remotes in this place for exploits. It's my game, use a playtest.
>
> **Claude:** *(Calls `discovery_luau`, runs it with `execute_luau` in Edit, and finds `ReplicatedStorage.Remotes.BuyItem`, handled in `ServerScriptService.Shop`. Reads the handler with `script_read`, then calls `audit_remote`.)*
> The static audit flags `BuyItem` as **critical**. The handler subtracts a `price` the client sends, with no type check and no lower bound. It also has no rate limit. I'll confirm this in a playtest.
>
> *(Calls `generate_attacks`, `start_stop_play`, then `execute_luau` on the Server with the probe and on the Client with the attacks, then collects and calls `check_run`.)*
> Confirmed. `BuyItem:FireServer("Sword", -1e9)` gave the player a Sword **and** 1,000,000,100 coins. 12 of 22 attacks changed state they shouldn't have. Report:
>
> *(Calls `write_report`. See [examples/eval-place-report.md](examples/eval-place-report.md) for the full output.)*
>
> | # | Severity | Remote | Issue | Source |
> |---|---|---|---|---|
> | 1 | critical | `BuyItem` | Client controls a value written to player stats: `price` | static |
> | 2 | critical | `BuyItem` | Playtest confirmed: price: negative number | playtest |
>
> **Fix:** never take a price from the client. Look it up on the server (`PRICES[itemName]`), check `typeof(itemName) == "string"`, check the player can afford it, and rate-limit per player.

## Eval

The eval set is 33 hand-written handler fixtures in [`eval/fixtures`](eval/fixtures): 22 with planted bugs and 11 safe ones (several modelled on real, well-defended handlers). The 25 **tuning** fixtures were written alongside the rules. The 8 **held-out** fixtures were written after the rules were frozen and never tuned on.

### Static audit: `npm run eval` ([eval/RESULTS.md](eval/RESULTS.md))

| Set | Vulnerable remotes detected | Bug classes found | Safe remotes with false positives (≥ medium) |
|---|---|---|---|
| Tuning | 17/17 (100%) | 28/28 | 0/8 |
| Held-out | 5/5 (100%) | 5/5 | 1/3 |
| **All** | **22/22 (100%)** | **33/33** | **1/11 (9%)** |

The held-out false positive is `hs03_buy_upgrade_safe`. The upgrade id is used in an attribute name (`upgradeId .. "Level"`), and "Level" looks like an economy stat to the text heuristic. It is left unfixed so the held-out number stays honest.

### Playtest attacks: `npm run eval:dynamic` ([eval/DYNAMIC_RESULTS.md](eval/DYNAMIC_RESULTS.md))

32 of the 33 fixtures (all but `h02`, see below) were installed in one Studio playtest (`eval/place/`, built by `npm run eval:place`). 519 generated attacks (1,447 remote calls) were fired from the client, and every one was recorded by the server probe.

| Set | Vulnerable remotes confirmed | Safe remotes with false positives |
|---|---|---|
| Tuning | 14/17 (82%) | 0/8 |
| Held-out | 1/4 (25%) | 0/3 |
| **All** | **15/21 (71%)** | **0/11 (0%)** |

The playtest only sees state changes, so it confirms fewer bugs than the static audit and never invents one. Of the 6 misses, 5 change nothing a solo playtest can observe:

- `loadstring` is disabled.
- A handler that only prints.
- A DataStore write.
- A loop over a template the eval place deliberately leaves out so a huge count can't freeze it.
- No replicated Tool to steal.

The sixth (`h04`) is a checker gap: a material count went to -2, but materials aren't on the currency list. One fixture (`h02`, a kick vote) needs a second player and is skipped. Static and playtest checks are meant to be used together: the audit covers everything, and the playtest proves what it can and hands you a working attack.

### A real game

On the author's own game, the only game remote is a well-defended camera-action handler. It has type checks, unit-vector checks and an 18-calls-per-second limit. The static audit reported **0 findings**. 22 playtest attacks (61 calls) changed **no state**: 21 ok, plus 1 inconclusive spam burst, because a single legitimate call changes no observable state.

## Limitations

- The static audit is a text heuristic over Luau, not a type checker. It follows handler parameters through local aliases and helper functions in the same snippet. It does not follow ModuleScripts, metatables or cross-script data flow.
- Playtest attacks run with one client. Attacks that need two real players (kick votes, trades, griefing a second player's plot) are v2. A decoy "other player" model stands in for now.
- The probe snapshots the player, their character, the decoy and core container counts, plus any paths you add with `watch`. Effects elsewhere (DataStores, other services) are not seen.
- Burst attacks are judged against one legitimate call. If that call changes no numeric state, the burst is "inconclusive", not "ok".

## Development

```powershell
npm test            # vitest: lexer, rules, attacks, checker, report, MCP server in-memory
npm run eval        # static eval -> eval/RESULTS.md
npm run eval:place  # build the playtest bundle -> eval/place/
npm run eval:dynamic  # score eval/place/results.json -> eval/DYNAMIC_RESULTS.md
```

MIT licensed.
