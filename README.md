# RemoteGuard

Security checks for Roblox games you own. RemoteGuard is an MCP server (and a CLI) that finds exploitable `RemoteEvent` / `RemoteFunction` handlers, unfiltered player text, client-chosen teleports, gamepass and admin checks that only run on the client, broken purchase and DataStore code, backdoors and leaked secrets, suggests minimal patches, and replays the same attacks afterwards to show whether the patch worked.

![Claude Code using RemoteGuard and the Roblox Studio MCP: it audits a shop remote, runs playtest attacks in Studio, confirms a negative price turns 1 coin into 1,000,000,001, and reports the findings](docs/demo-studio.gif)

_In Studio (4x speed): Claude Code runs `plan_audit` on a shop whose `BuyItem` remote trusts the client's price, starts a playtest through the Roblox Studio MCP, fires 22 attacks from the client and scores them with `check_run`. A price of `-1e9` turned 1 coin into 1,000,000,001. The patch from `suggest_fix` was shown but not applied. The shop was a deliberately vulnerable demo remote._

![RemoteGuard CLI scanning a shop remote that trusts the client's price, then printing a suggested patch](docs/demo.gif)

_Without Studio: the CLI (`scan` then `fix`) on [`examples/shop`](examples/shop), the eval fixture `v01`. All the output is real; [`docs/demo/make_demo.py`](docs/demo/make_demo.py) runs the commands and renders the GIF._

What it checks:

1. **Remote handlers (static).** Client-chosen prices and amounts, trusted Instances (other players' objects), NaN/infinity that slip past range checks, missing type checks, rate limits, affordability and distance checks, unbounded strings and tables, `loadstring`. It handles `OnServerEvent`, `OnServerInvoke`, `UnreliableRemoteEvent`, handlers inside ModuleScripts, remote wrapper modules (`Remotes.X.OnServerEvent`, `Net:On("X", fn)`), Knit client methods and ByteNet/Red/Packet-style `packet.listen`.
2. **Economy.** `MarketplaceService.ProcessReceipt` misuse (no product check, unverified player, granting before the save), client-controlled DataStore keys and values, `SetAsync` overwriting player data, DataStore calls without `pcall`, no `BindToClose` save, no session locking.
3. **Backdoors.** `require(<asset id>)` (including ids built at runtime), `loadstring`, `getfenv`/`setfenv`, `InsertService:LoadAsset`, long encoded strings, and scripts hidden deep inside models. Patterns only, no list of "known bad" ids.
4. **Exposure.** Discord webhooks, API keys and tokens, and admin UserId lists that clients can read, plus server-only logic in client-visible containers. Clients can read everything in ReplicatedStorage, ReplicatedFirst, Workspace, StarterGui, StarterPlayer and StarterPack.
5. **Distance.** ProximityPrompt, ClickDetector, Touched and hit/pickup remotes that act on a target without a server-side distance check.
6. **Text filtering.** Player-typed text that other players see (pet names, signs, bios, nametags, custom chat bubbles) without `TextService` filtering: set on `.Text`, sent with `FireAllClients` or `FireClient` to others, stored in a replicated attribute, or published with MessagingService. [Roblox requires filtering](https://create.roblox.com/docs/ui/text-filtering) and removes games that don't filter.
7. **Movement and teleports.** Remotes that move the player's character to a position or CFrame the client sent (`CFrame =`, `PivotTo`, `MoveTo`, `SetPrimaryPartCFrame`) with no distance check from where the character is. That's the "fast travel" or "respawn here" remote that lets exploiters teleport past walls and obby stages.
8. **Client-only checks.** In LocalScripts: gamepass, group, Premium and admin checks that open a door, teleport, give a tool or fire a remote. When the server scripts are scanned too, a remote fired after a client-side gamepass check is matched to its server handler, and reported as high if the server never checks again. Also anti-cheats that kick from a LocalScript, and leaderstat or Backpack changes that never replicate.
9. **Outgoing HTTP.** Client values in `HttpService` requests: a client-chosen URL (critical), client text pasted into a URL path or query (high), or client text forwarded to a webhook without a rate limit and length cap (medium).
10. **Timing and logic.** A check followed by a wait before the balance or flag changes (two quick calls both pass), `PromptProductPurchaseFinished` used as proof of purchase, permanent rewards saved from a gamepass check that a free trial also passes, `InvokeClient` without a way out, teleport data trusted as if the server wrote it, speed checks that read `WalkSpeed` on the server, admins recognised by username, and one default-data table shared by every player.
11. **Client-chosen names.** `stats[statName] += 1` or `Module[action](...)` where the client picks `statName` or `action`.
12. **Playtest attacks.** For remotes, it writes Luau that the AI runs in a **Studio playtest** through the official [Roblox Studio MCP](https://create.roblox.com/docs/studio/mcp). A client script fires crafted arguments, a server probe snapshots state before and after, and `check_run` judges each result.
13. **Fixes and proof.** `suggest_fix` returns a minimal patch (a diff) that uses small Luau security modules: `RemoteValidator`, `RateLimiter`, `SafeDataStore` and `SafeText`. A fifth module, `MovementGuard`, is offered for server-side speed, fly and noclip checks. RemoteGuard **never edits your scripts**. The AI shows you the patch and applies it only after you approve. Then `replay_attacks` fires the attacks that worked again, and `prove_fix` says whether each hole is closed and whether normal use still works.

This server never talks to Studio itself. It only analyses code and generates Luau. The AI client runs that Luau through the Studio MCP, so every attack happens inside a local playtest.

## Safety

- **Only test games you own**, and only in **Studio playtests**. Never point this at live servers or the live Roblox client. Automating the Roblox client or joining live servers breaks the Roblox Terms of Use.
- The probe, attack, collect and cleanup scripts refuse to run unless `RunService:IsStudio()` and `RunService:IsRunning()` are true. `discovery_luau` is read-only, refuses to run outside Studio, and also works in Edit mode.
- The tools are read-only: they analyse text and return Luau. Everything the probe creates (a decoy "other player", a marker remote, a results value, a stop signal) lives only in the playtest DataModel and is gone when the playtest stops. Nothing is written to your place.
- Some attacks (`1e15`, `math.huge`) can freeze a playtest when a game loops on a client-supplied count. That freeze is the finding, but save your work first.
- If Studio MCP calls get flaky after a Studio or Assistant plugin update, restart Studio.

## Install

Requires Node 20+.

### Claude Code

```powershell
claude mcp add --scope user remoteguard -- npx -y remoteguard-mcp
```

From source, replace the command with `node C:\path\to\remoteguard\dist\index.js`. Inside this repo, `.mcp.json` already registers the server for the project; Claude Code asks you to approve it the first time.

You also need the Roblox Studio MCP connected, with Studio open on the place you want to test.

### Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.remoteguard]
command = "npx"
args = ["-y", "remoteguard-mcp"]
```

Or run `codex mcp add remoteguard -- npx -y remoteguard-mcp`.

### Other MCP clients

Any client that runs stdio MCP servers can use the same command. The config shapes below follow each client's documentation:

- **Cursor** (`.cursor/mcp.json`) and **Claude Desktop** (`claude_desktop_config.json`):
  ```json
  { "mcpServers": { "remoteguard": { "command": "npx", "args": ["-y", "remoteguard-mcp"] } } }
  ```
- **VS Code** (`.vscode/mcp.json`):
  ```json
  { "servers": { "remoteguard": { "type": "stdio", "command": "npx", "args": ["-y", "remoteguard-mcp"] } } }
  ```
- On Windows, if a client can't start `npx`, use `"command": "cmd", "args": ["/c", "npx", "-y", "remoteguard-mcp"]`.

Only Claude Code has been tested with RemoteGuard. The Codex, Cursor, VS Code and Claude Desktop configs above were not tried for this release. Clients without MCP prompt support can call the `plan_audit` tool instead, and clients without resource support can use `get_security_module` and `zero_trust_rules`.

### From source

```powershell
git clone https://github.com/uimolten/remoteguard.git
cd remoteguard
npm install
npm run build
npm test
```

## One-step audit

Ask your AI to run one of the prompts, or call `plan_audit` yourself. Each returns the full plan: discover scripts and remotes, audit each, confirm with playtest attacks, report, and (in fix mode) offer patches. Severity comes with plain-language explanations.

| Prompt (Claude Code name) | What it does |
|---|---|
| `remoteguard-audit` (`/mcp__remoteguard__remoteguard-audit`) | Full audit, then offers patches. Patches are applied only after you approve them. |
| `full-security-audit` (`/mcp__remoteguard__full-security-audit`) | Report only, ranked CRITICAL / HIGH / MEDIUM / LOW with a plain-language exploit scenario for each finding. Changes nothing. |
| `audit-recent-changes` (`/mcp__remoteguard__audit-recent-changes`) | Only scripts changed in this session or since the last git commit (`git status` / `git diff --name-only HEAD`). |

Each prompt takes an optional `scope` (for example "the shop").

## Tools

All tools are read-only: they analyse text and return JSON, Markdown, Luau or a diff.

| Tool | What it does |
|---|---|
| `plan_audit(mode?, studio?, scope?)` | The step-by-step plan behind the prompts. `mode`: `fix`, `report_only` or `recent_changes`. |
| `inventory_luau(include_source?, offset?, limit?)` | Read-only Luau (Studio only) that prints JSON listing every script with its path, class and depth inside models, and optionally its source. Paged for big games. |
| `audit_scripts(inventory_json \| scripts, checks?, validators?, rate_limiters?, previous_ids?, ...)` | Runs every check over many scripts at once (the whole game). Follows remote handlers across ModuleScripts. `validators` and `rate_limiters` name your own helper functions. `previous_ids` (ids from an earlier audit) adds what is new, fixed and remaining. |
| `audit_remote(handler_code, remote_name, compact?)` | Static audit of the handler(s) for one remote. |
| `scan_backdoors(...)`, `scan_exposure(...)`, `audit_datastore(...)`, `scan_client_trust(...)` | One check family each. Same input as `audit_scripts`. Pass server scripts along with LocalScripts to `scan_client_trust` so it can match remotes to their handlers. |
| `suggest_fix(handler_code, remote_name?, findings?, min_severity?)` | Minimal patch plus unified diff, the steps that need a human decision, the modules to install, and a re-audit of the patched code. |
| `get_security_module(name)` | Luau source of `RemoteValidator`, `RateLimiter`, `SafeDataStore`, `SafeText` or `MovementGuard`. |
| `zero_trust_rules()` | The rules RemoteGuard checks against, in plain language. |
| `generate_attacks(remote_name, handler_code, ...)` | Attack cases plus `server_probe_luau`, `client_attack_luau`, `collect_luau` and `cleanup_luau`. |
| `check_result(...)` / `check_run(results_json, ...)` | Judge one attack, or a whole run, from before/after state snapshots. `check_run` also returns a `replay_case`: the attacks that worked. |
| `replay_attacks(case_json)` | Takes that `replay_case` and returns Luau that fires exactly those attacks again, plus one normal call, after the patch is applied. |
| `prove_fix(case_json, results_json)` | Compares the two runs: which attacks are now blocked, which still work, and whether the normal call still does its job. |
| `secure_remote_template(kind)` | A complete, safe server handler to start from: `buy`, `sell`, `claim`, `equip`, `damage`, `teleport` or `player_text`. |
| `write_report(findings, ...)` | Markdown report from any mix of static and playtest findings. |
| `discovery_luau()` | Luau that lists every remote and every script that handles `OnServerEvent` / `OnServerInvoke`. |

Resources: `remoteguard://modules/<Name>.luau` for each of the five modules, and `remoteguard://rules/zero-trust`.

The playtest workflow, all through the Studio MCP:

1. `start_stop_play` to start a playtest.
2. `execute_luau` (Server) with `server_probe_luau`.
3. `execute_luau` (Client) with `client_attack_luau`.
4. `execute_luau` (Server) with `collect_luau`, then pass its output to `check_run`.
5. Pass the findings to `write_report`. Optionally run `cleanup_luau` (Server), then call `start_stop_play` to stop the playtest.
6. After you approve and apply a patch: start a new playtest, run the Luau from `replay_attacks` the same way, and pass the output to `prove_fix`.

If the place needs a known starting state between attacks, add a `BindableFunction` named `ServerStorage.__RemoteGuardReset`. The probe calls it with `(player, "attack")` before every attack and `(player, "remote")` between remotes.

### Finding format

Every tool returns findings in one format. This is from `remoteguard-mcp scan examples/shop --json --compact`, with `fix_instructions` shortened:

```json
{
  "id": "RG-TRUSTED_CLIENT_VALUE-e35745",
  "severity": "critical",
  "category": "trusted-client-value",
  "rule": "TRUSTED_CLIENT_VALUE",
  "path": "BuyItem",
  "title": "Client controls a value written to player stats: `price`",
  "exploit_scenario": "An exploiter could give themselves unlimited coins by choosing `price`: a huge, negative or NaN value goes straight into their stats.",
  "fix_instructions": "Never take prices, amounts or rewards from the client. Look the value up on the server (...)",
  "file": "ServerScriptService.Server.Shop",
  "line": 8,
  "param": "price",
  "suggested_module": "RemoteValidator",
  "source": "static"
}
```

`path` is the remote, or the script for script-level checks. `id` stays the same across runs while the code is unchanged (it hashes the rule, path, file, param and line). Non-compact output also has `detail`, `evidence` and the `attack`. For big games, pass `compact: true`, `min_severity` and `limit`.

### Security modules

`suggest_fix` patches use small Luau modules from [`modules/`](modules). Install them as ModuleScripts in `ServerScriptService.RemoteGuard`.

- **RemoteValidator**: type, range, integer, NaN/infinity and string-length checks, enum whitelists, vectors and CFrames, Instance class, ownership (`OwnerUserId`), distance (`near`, `canTarget`), table schemas and array caps.
- **RateLimiter**: a per-player token bucket. Excess calls are dropped. It never kicks or bans, so laggy players aren't punished.
- **SafeDataStore**: `UpdateAsync` with `pcall`, retries with backoff, and a `BindToClose` helper. It does not do session locking; for that, use ProfileStore.
- **SafeText**: `SafeText.forBroadcast(text, player, maxLength)` and `SafeText.forUser(...)`. They check the type and length, run `TextService:FilterStringAsync` and `GetNonChatStringFor...Async` in a `pcall`, and return `nil` (show nothing) when anything fails.
- **MovementGuard**: server-side movement checks. Every 0.25 s it compares each character's horizontal movement with its server-side `WalkSpeed`, checks upward speed, and raycasts between the last and current positions for walls the character could not have walked through (anchored, collidable, thick enough, in a collision group that collides with the character's). A flagged player is put back at their last good position; it never kicks. Call `MovementGuard.allowTeleport(player)` before your own server teleports. Seated and dead players are skipped.

The modules are tested in the Luau CLI against mocks (`test/modules.test.ts`). `RemoteValidator` rejects every invalid payload that `generate_attacks` produces for the eval's vulnerable fixtures. In one Studio playtest of [`lab/`](lab), the remotes fixed with `RemoteValidator` and `RateLimiter` blocked every attack that worked on the unfixed ones, `SafeText` worked with the real TextService, and MovementGuard set back teleporting, flying, speed hacks and walking through a wall (at once, and with a pause inside it), while leaving walking, jumping, pushing against a wall and circling a pillar alone. That is one character in an empty place with no lag, not a busy game. `SafeDataStore` has not been run in Studio. The thresholds (speed multiplier, slack, rise speed, wall thickness) are guesses that will need tuning per game, and it doesn't know about your own speed boosts, launch pads or vehicles unless you call `allowTeleport` or raise its limits.

## CLI and CI

```text
remoteguard-mcp scan <folder> [--json] [--fail-on high] [--min-severity low] [--checks remotes,backdoors,exposure,datastore,distance,client,logic] [--compact]
                              [--baseline <file>] [--update-baseline] [--changed <git ref>] [--sarif <file>] [--config <file>]
remoteguard-mcp fix <file> [--remote <name>]      # prints a diff; never writes files
remoteguard-mcp module <RemoteValidator|RateLimiter|SafeDataStore|SafeText|MovementGuard>
remoteguard-mcp template <buy|sell|claim|equip|damage|teleport|player_text>
remoteguard-mcp init [folder] [--write]           # Claude Code setup for a project; only prints without --write
```

`scan` reads every `.lua`/`.luau` file in the folder, skipping `node_modules`, `Packages` and `DevPackages`. It prints a Markdown report, or JSON in the finding format with `--json`. It exits 1 when any finding is at or above `--fail-on` (default `high`), 0 otherwise, and 2 on usage errors. If the folder has a Rojo `default.project.json`, files are mapped to game paths (`src/shared/Config.luau` → `ReplicatedStorage.Shared.Config`), which the exposure check needs to know what clients can read. The `client` check treats `*.client.luau` files (Rojo's naming) as LocalScripts. Remote findings list the playtest attack that would confirm them, marked as not run.

`.d.luau` type files are skipped. `loadstring` and `setfenv` in files the Rojo project doesn't map (test tools) are rated low, since they never run in the game.

**Existing games.** `--update-baseline` saves today's findings to `remoteguard-baseline.json`. After that, `--baseline remoteguard-baseline.json` fails only on new ones. `--changed main` reports only files changed since `main`, but still reads the whole project so values can be followed across modules. `--sarif out.sarif` writes the format GitHub code scanning reads (not tried on GitHub yet).

**Accepting a finding.** Put `-- remoteguard: ignore RULE_NAME why it is fine` on the line or the line above, or `-- remoteguard: ignore-file RULE_NAME why` at the top of the file. The reason is required, ignored findings are counted in the report, and `BACKDOOR_` rules can't be ignored from a comment, because a free model could carry the comment too.

**Project settings** go in `remoteguard.json`:

```json
{
  "validators": ["Guard.checkAmount"],
  "rate_limiters": ["Throttle.allow"],
  "ignore": [{ "rule": "NO_RATE_LIMIT", "path": "ServerScriptService/Debug", "reason": "only loaded in Studio" }],
  "fail_on": "high"
}
```

**Checking while Claude Code writes.** `npx remoteguard-mcp init . --write` adds the MCP server to `.mcp.json` and a hook to `.claude/settings.json`. After Claude edits a Luau file, the hook scans it and tells Claude about new high and critical findings.

GitHub Actions example (`.github/workflows/remoteguard.yml`):

```yaml
name: RemoteGuard
on: [push, pull_request]
jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: Scan Luau
        run: |
          status=0
          npx -y remoteguard-mcp@0.4.0 scan . --fail-on high > remoteguard-report.md || status=$?
          cat remoteguard-report.md >> "$GITHUB_STEP_SUMMARY"
          exit $status
```

The step script was tested locally with a fake `GITHUB_STEP_SUMMARY`, not on GitHub.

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

Most of this comes from hand-written fixtures. For code it was not written for, see [Real games](#real-games).


- [`eval/fixtures`](eval/fixtures): 113 remote handlers. 67 have planted bugs and 46 are safe, several of them modelled on real, well-defended handlers.
- [`eval/scanners`](eval/scanners): 106 scripts for the backdoor, exposure, DataStore, distance, client-trust and logic checks. 59 have a planted bug.

**Tuning** fixtures were written alongside the rules. **Held-out** fixtures were written after the rules were frozen. A false positive is any finding at medium severity or above on a safe fixture.

### Static checks: `npm run eval` ([eval/RESULTS.md](eval/RESULTS.md), [eval/SCANNER_RESULTS.md](eval/SCANNER_RESULTS.md))

| Set | Vulnerable detected | Bug classes found | Safe with false positives |
|---|---|---|---|
| Remotes, tuning | 45/45 | 66/66 | 0/32 |
| Remotes, held-out | 22/22 | 23/23 | 0/14 |
| Scanners, tuning | 39/39 | | 0/31 |
| Scanners, held-out | 20/20 | | 0/16 |

These numbers are after fixing what the held-out sets found, so they are not clean held-out numbers:

- **Held-out v1** (v0.1.0): the `hs03` false positive was fixed in v0.2.0.
- **Held-out v2** (6 vulnerable and 4 safe remotes, 8 vulnerable and 8 safe scanner fixtures). These were written after the rules were frozen at commit `89e5bc2` and run once. That first run is saved in [eval/holdout-v2/](eval/holdout-v2):

| Held-out v2, first run | Vulnerable detected | Safe with false positives |
|---|---|---|
| Remotes | 6/6 | 1/4 (`hs06`: a read-only RemoteFunction flagged `NO_RATE_LIMIT` at medium) |
| Scanners | 5/8 | 0/8 |

The three scanner misses were:

- `hb01`: an asset id built with `tonumber("38" .. "21" ..)`.
- `hb02`: `local run = loadstring`.
- `hx01`: a coin-pickup remote with no distance check.

Fixing `hx01` also uncovered a real bug: `~=`, `<=` and `>=` were read as assignments, which produced a false critical `TRUSTED_CLIENT_VALUE` on the coin parameter. All four issues are fixed and have regression tests.

- **Held-out v3** (v0.3.0: 6 vulnerable and 4 safe remotes for the text, teleport and HTTP rules, 3 vulnerable and 2 safe client-trust scripts). These were written after the rules were frozen at commit `90d7b94`, committed, then run once. That first run is saved in [eval/holdout-v3/](eval/holdout-v3):

| Held-out v3, first run | Vulnerable detected | Safe with false positives |
|---|---|---|
| Remotes | 4/6 | 0/4 |
| Client-trust scanner | 2/3 | 0/2 |

The three misses were:

- `h16`: the client value sat in the `Url` field of a `RequestAsync({ ... })` table spread over several lines.
- `h17`: the player parameter was named `reporter`. RemoteGuard didn't recognise it as the player, reported a wrong `MISSING_PLAYER_PARAM` instead, and never checked the webhook call.
- `hc03`: a fly check written as `AssemblyLinearVelocity.Magnitude > 150`.

All three are fixed.

- **Held-out v4** (v0.4.0: 5 vulnerable and 3 safe remotes, 9 vulnerable and 6 safe scanner scripts). Written after the rules were frozen at commit `dbce4d2`, then run. That first run is saved in [eval/holdout-v4/](eval/holdout-v4):

| Held-out v4, first run | Vulnerable detected | Safe with false positives |
|---|---|---|
| Remotes | 4/5 (`h33`: damage read from a client table that also holds the target) | 0/3 |
| Scanners | 9/9 | 1/6 (`hds30`: a failed load that is remembered and not saved) |

Both are fixed. Expect new code in the wild to do worse than the post-fix numbers.

One tuning fixture was relabelled in v0.3.0. `v08` (a remote that sets the character's CFrame to whatever the client sends) used to expect `MISSING_NUMERIC_VALIDATION`. It now expects `CLIENT_SETS_POSITION`, the rule written for exactly that bug, which replaces the numeric finding on that line.

### Playtest attacks: `npm run eval:dynamic` ([eval/DYNAMIC_RESULTS.md](eval/DYNAMIC_RESULTS.md))

This was recorded with v0.1.0 in one Studio playtest:

- 32 of the original 33 fixtures were installed. `h02`, a kick vote, needs a second player.
- 519 generated attacks were fired, 1,447 remote calls in total, and every one was recorded by the server probe.

The v0.2.0 checker re-scores the same recording:

| Set | Vulnerable remotes confirmed | Safe remotes with false positives |
|---|---|---|
| Tuning | 14/17 | 0/8 |
| Held-out | 2/4 | 0/3 |
| **All** | **16/21 (76%)** | **0/11** |

This is up from 15/21 in v0.1.0. The only checker change is that material counts (wood, stone, ore) now count as currency, which confirms `h04`. That change was made after seeing the miss.

**The generated attacks have not been run in a playtest for anything new in v0.2.0, v0.3.0 or v0.4.0.** That covers the new remote fixtures, the Knit, wrapper, ByteNet, UnreliableRemoteEvent and receipt support, the text, teleport, HTTP and client-trust checks, the patched handlers, `replay_attacks` and `prove_fix`. The secure templates and the replay logic are tested in the Luau command line and unit tests, not in Studio.

What has been run in Studio is the lab in [`lab/`](lab): hand-written vulnerable remotes next to fixed ones, attacked from the client. Open `RemoteGuardLab.rbxlx`, press Play, wait about two minutes and read the Output window. In the run on 2026-12-24, all 7 attacks worked on the vulnerable version and failed on the fixed one:

| Attack | Vulnerable version | Fixed version |
|---|---|---|
| Price sent by the client | 100 → 1,000,100 coins | 100 |
| NaN past a range check | 100 → NaN coins | 100 |
| 10 purchases at once while the script waits, money for 1 | 10 items, -900 coins | 1 item, 0 coins |
| One-time reward with a late flag, 10 calls at once | 100 → 600 coins | 150 (paid once) |
| Stat name chosen by the client | 1 free win | 0 |
| 100 calls in one frame | 100 → 200 coins | 105 |
| Hit a target 150 studs away | 20 damage | 0 |

The same run also showed how Roblox itself behaves:

- **ProximityPrompt hold time is not enforced.** A client set `HoldDuration` to 0 on its own copy and triggered a 1-second prompt after 0.1 seconds, from 5 studs away. From 150 studs, `Triggered` did not reach the server.
- **A sword handle made 400 studs wide on the client** hit a target 6 studs away but not one at 150 studs. Other ways of faking touches need an exploit tool and were not tested.
- `WalkSpeed` changed by the client stays 16 on the server, and `InvokeClient` to a client that never answers was still waiting after 5 seconds.

These remotes were written for the lab, so this shows that the attacks and the fixes are real, not how often RemoteGuard finds such bugs.

The playtest only sees state changes, so it confirms fewer bugs than the static audit and never invents one. Of the 5 misses, 4 change nothing a solo playtest can observe:

- `loadstring` is disabled.
- One handler only prints.
- One fixture only writes to a DataStore.
- One loops over a template the eval place leaves out.

The fifth is a Tool steal with no replicated Tool to steal.

### suggest_fix

For every vulnerable remote fixture, `test/fix.test.ts` checks:

- The patched code has no high or critical findings when re-audited.
- The patched code compiles with `luau-compile`.
- Every safe fixture is left unchanged.

The exceptions are `h02` (kick vote) and `h30` (a balance check that belongs in a helper function, before the guild bank is credited): the patch hands those steps to you. "Passes the audit" is a static check. The patches have not been applied to a real game and play-tested yet.

### Real games

38 public Roblox game repositories were scanned: 20 while writing the v0.4.0 rules, 18 only once the rules were frozen. Details are in [eval/REAL_GAMES.md](eval/REAL_GAMES.md).

- **First run on the 18:** 70 critical or high findings. Read by hand, 4 were worth fixing, 8 were right but rated too high, and **58 were wrong**. 45 of those were `loadstring` warnings, nearly all in two projects' offline test tools.
- **After fixing the causes:** 10 critical or high findings on the same 18 games, and 13 games with none. This is not a clean number, since it comes after reading the findings.

So expect some false alarms on a new game, and read a finding before you change code because of it.

On the author's own game (v0.1.0 run), the only game remote is a well-defended camera-action handler. The static audit reported **0 findings**. 22 playtest attacks (61 calls) changed **no state**: 21 were ok and 1 spam burst was inconclusive.

## Limitations

- The static checks are text heuristics over Luau, not a type checker. They follow handler parameters through local aliases, helper functions, forwarders and ModuleScripts passed in the same call (`audit_scripts`, `scan`), but not metatables or dynamic requires.
- Knit, wrappers and ByteNet-style packets are recognised by common call shapes (`.Client:Method`, `:On("Name", fn)`, `.listen(fn)`). Unusual wrappers may be missed; the plan tells the AI to read those handlers itself.
- Timing checks (`CHECK_THEN_WAIT`) follow one function and the helpers it calls. A race spread over several remotes is missed.
- An object the client points at can lead to a wrong finding when a number read from its attributes is passed through several helper functions.
- Session-locking detection looks for ProfileStore/ProfileService or lock keywords. A custom lock with other names may be reported as missing.
- Text filtering is recognised when the value goes through `FilterStringAsync`, `SafeText`, or a function whose name contains filter, censor, sanitize or moderate. A display path it doesn't know (for example a ModuleScript that builds the nametag) is missed, and text kept on the server only is not flagged.
- The client-trust check follows a gate into its `if` block, a guard clause (`if not owns then return end`), or a variable set from a `pcall`. Checks stored in module state or passed through several functions are missed. Matching a client remote to its server handler is by remote name.
- `CLIENT_SETS_POSITION` only covers remotes that move the player's own character. It can't see noclip or speed hacks, since exploiters do those without any remote; that's what MovementGuard is for.
- Playtest attacks run with one client, so `prove_fix` can only replay what one client can do. Attacks that need two real players (kick votes, trades) are not covered; a decoy "other player" model stands in. `UnreliableRemoteEvent` payloads over about 900 bytes are dropped by Roblox, so long-string attacks on them may not arrive.
- The probe snapshots the player, their character, the decoy and core container counts, plus any paths you add with `watch`. Effects elsewhere (DataStores, other services) are not seen.
- Burst attacks are judged against one legitimate call. If that call changes no numeric state, the burst is "inconclusive", not "ok".

## Development

```powershell
npm test            # vitest: rules, scanners, fixes, CLI, MCP server in-memory (Luau module tests need `luau` on PATH, else they skip)
npm run eval        # static eval -> eval/RESULTS.md and eval/SCANNER_RESULTS.md
npm run eval:place  # build the playtest bundle -> eval/place/
npm run eval:dynamic  # score eval/place/results.json -> eval/DYNAMIC_RESULTS.md
```

MIT licensed.
