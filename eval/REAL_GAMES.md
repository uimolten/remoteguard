# Real games

Hand-written fixtures only show that the rules do what they were written for. To see how RemoteGuard does on code it was not written for, 38 public Roblox game repositories from GitHub were scanned with the CLI (`scan . --json`). The code is not included here, and the games are not named, because some of the bugs in them are real and still open.

- **Tuning half** (20 games): used while writing the v0.4.0 rules.
- **Held-out half** (18 games): scanned once after the rules were frozen (commit `dbce4d2`).

## Held-out half, first run

Every critical and high finding (70) was read by hand:

| What the finding was | Count |
|---|---|
| Worth fixing (a beam attack that takes its damage and effects from the client, unchecked; an admin list that clients can read) | 4 |
| Correct but rated too high (no rate limit on a remote the server validates well) | 8 |
| Wrong | 58 |

45 of the 58 wrong ones were `loadstring`/`setfenv` warnings, nearly all of them in two projects' offline test tools that never run in the game. The other 13:

- 4 critical: 3 from one handler whose code was read past its end, because a Luau if-expression (`if a then b else c`) has no `end`, and 1 on an object the server had already verified
- 4 asset ids or names that looked like secrets because the variable was called `token` or `secret`
- 2 behind an admin check written as `if not ADMIN_IDS[player.UserId]`
- 2 on a plot number that has to equal the server's own
- 1 purchase handler that looks up the buyer through a helper function

Two of the 18 games also took minutes to scan.

## After fixing those

| Critical + high findings | First run | Now |
|---|---|---|
| Held-out half (18 games) | 70 | 10, in 5 games |
| Tuning half (20 games) | 39 | 38, in 11 games |

The slowest game (641 scripts, 263,000 lines) went from several minutes to about 10 seconds. These "now" numbers come after reading the findings, so they are not clean held-out numbers. Expect some false alarms on a new game, and read a finding before changing code because of it.

Of the 10 that remain in the held-out half, 6 are about the same beam remote and 1 is known to be wrong (a sliding door that reads its direction from an attribute the server set).
Medium and low findings were not all read by hand.
