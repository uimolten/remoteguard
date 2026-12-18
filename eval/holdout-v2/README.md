# Held-out v2: first run

These files hold the eval output from the **first and only run** of the held-out v2 fixtures. The fixtures were written after the v0.2.0 rules were frozen at commit `89e5bc2`:

- remote handlers: `h06`–`h11` and `hs04`–`hs07` in `eval/fixtures/holdout-*`
- scanner fixtures: `eval/scanners/*/holdout-*`

| | Vulnerable detected | Safe with false positives |
|---|---|---|
| Remotes | 6/6 | 1/4 (`hs06`: `NO_RATE_LIMIT` at medium on a read-only RemoteFunction) |
| Scanners | 5/8 (missed `hb01`, `hb02`, `hx01`) | 0/8 |

The misses and the false positive were fixed in the next commit, together with a bug found while fixing `hx01`: comparisons such as `~=` were read as assignments. After those fixes, the current `eval/RESULTS.md` and `eval/SCANNER_RESULTS.md` show 100% with 0 false positives. Those later numbers are not clean held-out results. The table above is.
