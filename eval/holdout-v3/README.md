# Held-out v3: first run

These files hold the eval output from the **first and only run** of the held-out v3 fixtures. The fixtures were written after the v0.3.0 rules were frozen at commit `90d7b94`, and committed (`4ce0f4e`) before they were run:

- remote handlers: `h12`–`h17` and `hs08`–`hs11` in `eval/fixtures/holdout-*`
- client-trust scanner: `eval/scanners/clienttrust/holdout-*`

| | Vulnerable detected | Safe with false positives |
|---|---|---|
| Remotes (v3 only) | 4/6 (missed `h16`, `h17`) | 0/4 |
| Client-trust scanner | 2/3 (missed `hc03`) | 0/2 |

What was missed, and why:

- `h16`: the client value sits in the `Url = ...` field of a multi-line `RequestAsync({ ... })` table. The URL parser only looked at the line with the call.
- `h17`: the handler's first parameter is named `reporter`, which wasn't on the list of names for the player. So `CLIENT_TO_HTTP` was never checked, and a wrong `MISSING_PLAYER_PARAM` (medium) was reported instead. The client text also reached `PostAsync` through a `payload` variable built on earlier lines.
- `hc03`: the fly check reads `AssemblyLinearVelocity.Magnitude > 150`. The pattern only matched comparisons made directly on the velocity property.

These were fixed in the next commit. After the fixes, the current `eval/RESULTS.md` and `eval/SCANNER_RESULTS.md` show 100% with no false positives, but those later numbers are not clean held-out results. The table above is.
