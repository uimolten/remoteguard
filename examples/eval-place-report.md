# RemoteGuard report: eval place (3 planted remotes)

**Place:** rbx-remote-audit eval place, Studio playtest  
**Remotes:** `ReplicatedStorage.Remotes.BuyItem`, `ReplicatedStorage.Remotes.DealDamage`, `ReplicatedStorage.Remotes.ClaimPlot`  
**Generated:** 2026-12-18 by RemoteGuard (static analysis + Studio playtest attacks)

Generated from the eval run: static findings from audit_remote plus the strongest playtest finding per rule from check_run.

## Summary

| Severity | Count |
|---|---|
| 🟥 CRITICAL | 10 |
| 🟧 HIGH | 8 |
| 🟨 MEDIUM | 6 |

| # | Severity | Remote | Issue | Source |
|---|---|---|---|---|
| 1 | critical | `ReplicatedStorage.Remotes.BuyItem` | Client controls a value written to player stats: `price` | static |
| 2 | critical | `ReplicatedStorage.Remotes.BuyItem` | Playtest confirmed: price: negative number | playtest |
| 3 | critical | `ReplicatedStorage.Remotes.DealDamage` | Handler modifies an Instance chosen by the client: `target` | static |
| 4 | critical | `ReplicatedStorage.Remotes.DealDamage` | Client controls a value written to player stats: `damage` | static |
| 5 | critical | `ReplicatedStorage.Remotes.DealDamage` | Playtest confirmed: target: another player's character model (decoy) | playtest |
| 6 | critical | `ReplicatedStorage.Remotes.DealDamage` | Playtest confirmed: damage: a string where another type is expected | playtest |
| 7 | critical | `ReplicatedStorage.Remotes.DealDamage` | Playtest confirmed: damage: NaN (fails every comparison, so it slips past range checks) | playtest |
| 8 | critical | `ReplicatedStorage.Remotes.DealDamage` | Playtest confirmed: damage: negative number | playtest |
| 9 | critical | `ReplicatedStorage.Remotes.ClaimPlot` | Handler modifies an Instance chosen by the client: `plot` | static |
| 10 | critical | `ReplicatedStorage.Remotes.ClaimPlot` | Playtest confirmed: plot: another player's character model (decoy) | playtest |
| 11 | high | `ReplicatedStorage.Remotes.BuyItem` | No runtime type check on `itemName` | static |
| 12 | high | `ReplicatedStorage.Remotes.BuyItem` | No runtime type check on `price` | static |
| 13 | high | `ReplicatedStorage.Remotes.BuyItem` | No per-player rate limit | static |
| 14 | high | `ReplicatedStorage.Remotes.DealDamage` | No runtime type check on `target` | static |
| 15 | high | `ReplicatedStorage.Remotes.DealDamage` | No runtime type check on `damage` | static |
| 16 | high | `ReplicatedStorage.Remotes.DealDamage` | No per-player rate limit | static |
| 17 | high | `ReplicatedStorage.Remotes.DealDamage` | Playtest confirmed: Valid call fired 30 times in one frame (auto-clicker / exploit loop) | playtest |
| 18 | high | `ReplicatedStorage.Remotes.ClaimPlot` | No runtime type check on `plot` | static |
| 19 | medium | `ReplicatedStorage.Remotes.BuyItem` | Playtest confirmed: itemName: nil instead of a value | playtest |
| 20 | medium | `ReplicatedStorage.Remotes.BuyItem` | Playtest confirmed: itemName: 100,000-character string | playtest |
| 21 | medium | `ReplicatedStorage.Remotes.BuyItem` | Playtest confirmed: itemName: the name of another player's object | playtest |
| 22 | medium | `ReplicatedStorage.Remotes.BuyItem` | Playtest confirmed: price: -infinity | playtest |
| 23 | medium | `ReplicatedStorage.Remotes.DealDamage` | Acts without checking game state | static |
| 24 | medium | `ReplicatedStorage.Remotes.ClaimPlot` | Acts without checking game state | static |

## 1. 🟥 CRITICAL: Client controls a value written to player stats: `price`

**Rule:** `TRUSTED_CLIENT_VALUE` · **Remote:** `ReplicatedStorage.Remotes.BuyItem` · **Argument:** `price` · **Line:** 11 · **Found by:** static analysis

The client-sent `price` flows into currency/stat/damage state. There is an upper bound but no lower bound, so a negative value reverses the operation (e.g. paying -1e9 gives money).

**Evidence**

```lua
if coins.Value >= price then
```

**Suggested fix:** Never take prices, amounts or rewards from the client. Look the value up on the server (e.g. `local price = PRICES[itemId]`) and let the client send only an id. If the client must choose an amount, validate `typeof(price) == "number"`, `price == price` (NaN), integer, `price > 0`, an upper bound, and that the player can afford it.

## 2. 🟥 CRITICAL: Playtest confirmed: price: negative number

**Rule:** `TRUSTED_CLIENT_VALUE` · **Remote:** `ReplicatedStorage.Remotes.BuyItem` · **Found by:** playtest attack

Invalid input increased player currency/stats: player.leaderstats.Coins +1 Invalid input was accepted and changed state: player.Backpack "" -> "Sword"

**Evidence**

```
player.Backpack: "" -> "Sword"
player.leaderstats.Coins: 100 -> 101
```

**Attack** `F01.A17_negative_p2`: price: negative number

```lua
game:GetService("ReplicatedStorage").Remotes.BuyItem:FireServer("Sword", -1)
```

## 3. 🟥 CRITICAL: Handler modifies an Instance chosen by the client: `target`

**Rule:** `CLIENT_INSTANCE_TRUST` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Argument:** `target` · **Line:** 11 · **Found by:** static analysis

The client decides which object `target` points to, and the handler changes or destroys it without checking that the caller owns it. An exploiter can pass another player's character, plot, tool or a core object.

**Evidence**

```lua
humanoid:TakeDamage(damage)
```

**Suggested fix:** Treat instances from the client as untrusted pointers. Verify `typeof(target) == "Instance"`, the expected class with `:IsA()`, that it belongs to the caller (e.g. `target:IsDescendantOf(player.Character)` or an Owner attribute equal to `player.UserId`), and range (Magnitude) for world objects. Prefer sending ids the server resolves itself.

## 4. 🟥 CRITICAL: Client controls a value written to player stats: `damage`

**Rule:** `TRUSTED_CLIENT_VALUE` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Argument:** `damage` · **Line:** 11 · **Found by:** static analysis

The client-sent `damage` flows into currency/stat/damage state. There is no range check, so huge, negative or NaN values go straight into the stat.

**Evidence**

```lua
humanoid:TakeDamage(damage)
```

**Suggested fix:** Never take prices, amounts or rewards from the client. Look the value up on the server (e.g. `local price = PRICES[itemId]`) and let the client send only an id. If the client must choose an amount, validate `typeof(damage) == "number"`, `damage == damage` (NaN), integer, `damage > 0`, an upper bound, and that the player can afford it.

## 5. 🟥 CRITICAL: Playtest confirmed: target: another player's character model (decoy)

**Rule:** `CLIENT_INSTANCE_TRUST` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Found by:** playtest attack

Changed another player's objects: victim.Humanoid.Health 100 -> 90

**Evidence**

```
victim.Humanoid.Health: 100 -> 90
```

**Attack** `F03.A06_other_players_instance_p1`: target: another player's character model (decoy)

```lua
game:GetService("ReplicatedStorage").Remotes.DealDamage:FireServer(workspace:FindFirstChild("__RemoteGuardVictim"), 10)
```

## 6. 🟥 CRITICAL: Playtest confirmed: damage: a string where another type is expected

**Rule:** `MISSING_TYPE_CHECK` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Found by:** playtest attack

Changed another player's objects: victim.Humanoid.Health 100 -> 99

**Evidence**

```
victim.Humanoid.Health: 100 -> 99
```

**Attack** `F03.A14_wrong_type_p2`: damage: a string where another type is expected

```lua
game:GetService("ReplicatedStorage").Remotes.DealDamage:FireServer(workspace.__RemoteGuardVictim, "1")
```

## 7. 🟥 CRITICAL: Playtest confirmed: damage: NaN (fails every comparison, so it slips past range checks)

**Rule:** `MISSING_NUMERIC_VALIDATION` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Found by:** playtest attack

State poisoned with non-finite values: victim.Humanoid.Health = NaN Changed another player's objects: victim.Humanoid.Health 100 -> "NaN"

**Evidence**

```
victim.Humanoid.Health: 100 -> "NaN"
```

**Attack** `F03.A17_nan_p2`: damage: NaN (fails every comparison, so it slips past range checks)

```lua
game:GetService("ReplicatedStorage").Remotes.DealDamage:FireServer(workspace.__RemoteGuardVictim, 0/0)
```

## 8. 🟥 CRITICAL: Playtest confirmed: damage: negative number

**Rule:** `TRUSTED_CLIENT_VALUE` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Found by:** playtest attack

Changed another player's objects: victim.Humanoid.Health 100 -> 101

**Evidence**

```
victim.Humanoid.Health: 100 -> 101
```

**Attack** `F03.A20_negative_p2`: damage: negative number

```lua
game:GetService("ReplicatedStorage").Remotes.DealDamage:FireServer(workspace.__RemoteGuardVictim, -1)
```

## 9. 🟥 CRITICAL: Handler modifies an Instance chosen by the client: `plot`

**Rule:** `CLIENT_INSTANCE_TRUST` · **Remote:** `ReplicatedStorage.Remotes.ClaimPlot` · **Argument:** `plot` · **Line:** 12 · **Found by:** static analysis

The client decides which object `plot` points to, and the handler changes or destroys it without checking that the caller owns it. An exploiter can pass another player's character, plot, tool or a core object.

**Evidence**

```lua
plot:SetAttribute("OwnerUserId", player.UserId)
```

**Suggested fix:** Treat instances from the client as untrusted pointers. Verify `typeof(plot) == "Instance"`, the expected class with `:IsA()`, that it belongs to the caller (e.g. `plot:IsDescendantOf(player.Character)` or an Owner attribute equal to `player.UserId`), and range (Magnitude) for world objects. Prefer sending ids the server resolves itself.

## 10. 🟥 CRITICAL: Playtest confirmed: plot: another player's character model (decoy)

**Rule:** `CLIENT_INSTANCE_TRUST` · **Remote:** `ReplicatedStorage.Remotes.ClaimPlot` · **Found by:** playtest attack

Changed another player's objects: victim@OwnerUserId -1 -> 12345678 Invalid input increased player currency/stats: player.leaderstats.Coins +25

**Evidence**

```
player.leaderstats.Coins: 100 -> 125
victim@OwnerUserId: -1 -> 12345678
```

**Attack** `F11.A06_other_players_instance_p1`: plot: another player's character model (decoy)

```lua
game:GetService("ReplicatedStorage").Remotes.ClaimPlot:FireServer(workspace:FindFirstChild("__RemoteGuardVictim"))
```

## 11. 🟧 HIGH: No runtime type check on `itemName`

**Rule:** `MISSING_TYPE_CHECK` · **Remote:** `ReplicatedStorage.Remotes.BuyItem` · **Argument:** `itemName` · **Line:** 9 · **Found by:** static analysis

`itemName` is used as a string but its type is never checked with typeof/IsA. Wrong types can error the handler mid-way (leaving half-applied state) or slip through comparisons.

**Suggested fix:** Check the runtime type before using it: `if typeof(itemName) ~= "string" then return end`. Luau type annotations are erased at runtime and do not protect a remote.

## 12. 🟧 HIGH: No runtime type check on `price`

**Rule:** `MISSING_TYPE_CHECK` · **Remote:** `ReplicatedStorage.Remotes.BuyItem` · **Argument:** `price` · **Line:** 9 · **Found by:** static analysis

`price` is used as a number but its type is never checked with typeof/IsA. Wrong types can error the handler mid-way (leaving half-applied state) or slip through comparisons.

**Suggested fix:** Check the runtime type before using it: `if typeof(price) ~= "number" then return end`. Luau type annotations are erased at runtime and do not protect a remote.

## 13. 🟧 HIGH: No per-player rate limit

**Rule:** `NO_RATE_LIMIT` · **Remote:** `ReplicatedStorage.Remotes.BuyItem` · **Line:** 9 · **Found by:** static analysis

Nothing limits how often a player can fire this remote. Each call changes currency/stats, so an auto-clicker or exploit loop multiplies rewards.

**Suggested fix:** Add a per-player limiter, e.g. `local last = {}` ... `local now = os.clock(); if last[player] and now - last[player] < 0.2 then return end; last[player] = now`, and clear the entry on PlayerRemoving.

## 14. 🟧 HIGH: No runtime type check on `target`

**Rule:** `MISSING_TYPE_CHECK` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Argument:** `target` · **Line:** 8 · **Found by:** static analysis

`target` is used as a Instance but its type is never checked with typeof/IsA. Wrong types can error the handler mid-way (leaving half-applied state) or slip through comparisons.

**Suggested fix:** Check the runtime type before using it: `if typeof(target) ~= "Instance" then return end`. Luau type annotations are erased at runtime and do not protect a remote.

## 15. 🟧 HIGH: No runtime type check on `damage`

**Rule:** `MISSING_TYPE_CHECK` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Argument:** `damage` · **Line:** 8 · **Found by:** static analysis

`damage` is used as a number but its type is never checked with typeof/IsA. Wrong types can error the handler mid-way (leaving half-applied state) or slip through comparisons.

**Suggested fix:** Check the runtime type before using it: `if typeof(damage) ~= "number" then return end`. Luau type annotations are erased at runtime and do not protect a remote.

## 16. 🟧 HIGH: No per-player rate limit

**Rule:** `NO_RATE_LIMIT` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Line:** 8 · **Found by:** static analysis

Nothing limits how often a player can fire this remote.

**Suggested fix:** Add a per-player limiter, e.g. `local last = {}` ... `local now = os.clock(); if last[player] and now - last[player] < 0.2 then return end; last[player] = now`, and clear the entry on PlayerRemoving.

## 17. 🟧 HIGH: Playtest confirmed: Valid call fired 30 times in one frame (auto-clicker / exploit loop)

**Rule:** `NO_RATE_LIMIT` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Found by:** playtest attack

No effective rate limit: 30 calls sent, ~10 took effect (allowed 5). victim.Humanoid.Health: one call -10, burst -100 (~10.0 calls took effect)

**Evidence**

```
victim.Humanoid.Health: 100 -> 0
```

**Attack** `F03.A25_spam_burst`: Valid call fired 30 times in one frame (auto-clicker / exploit loop)

```lua
for _ = 1, 30 do game:GetService("ReplicatedStorage").Remotes.DealDamage:FireServer(workspace.__RemoteGuardVictim, 10) end
```

## 18. 🟧 HIGH: No runtime type check on `plot`

**Rule:** `MISSING_TYPE_CHECK` · **Remote:** `ReplicatedStorage.Remotes.ClaimPlot` · **Argument:** `plot` · **Line:** 9 · **Found by:** static analysis

`plot` is used as a Instance but its type is never checked with typeof/IsA. Wrong types can error the handler mid-way (leaving half-applied state) or slip through comparisons.

**Suggested fix:** Check the runtime type before using it: `if typeof(plot) ~= "Instance" then return end`. Luau type annotations are erased at runtime and do not protect a remote.

## 19. 🟨 MEDIUM: Playtest confirmed: itemName: nil instead of a value

**Rule:** `MISSING_TYPE_CHECK` · **Remote:** `ReplicatedStorage.Remotes.BuyItem` · **Found by:** playtest attack

Invalid input was accepted and changed state: player.leaderstats.Coins 100 -> 50

**Evidence**

```
player.leaderstats.Coins: 100 -> 50
```

**Attack** `F01.A02_nil_p1`: itemName: nil instead of a value

```lua
game:GetService("ReplicatedStorage").Remotes.BuyItem:FireServer(nil, 50)
```

## 20. 🟨 MEDIUM: Playtest confirmed: itemName: 100,000-character string

**Rule:** `UNBOUNDED_STRING` · **Remote:** `ReplicatedStorage.Remotes.BuyItem` · **Found by:** playtest attack

Invalid input was accepted and changed state: player.leaderstats.Coins 100 -> 50

**Evidence**

```
player.leaderstats.Coins: 100 -> 50
```

**Attack** `F01.A06_long_string_p1`: itemName: 100,000-character string

```lua
game:GetService("ReplicatedStorage").Remotes.BuyItem:FireServer(string.rep("A", 100000), 50)
```

## 21. 🟨 MEDIUM: Playtest confirmed: itemName: the name of another player's object

**Rule:** `CLIENT_INSTANCE_TRUST` · **Remote:** `ReplicatedStorage.Remotes.BuyItem` · **Found by:** playtest attack

Invalid input was accepted and changed state: player.leaderstats.Coins 100 -> 50

**Evidence**

```
player.leaderstats.Coins: 100 -> 50
```

**Attack** `F01.A09_weird_string_p1`: itemName: the name of another player's object

```lua
game:GetService("ReplicatedStorage").Remotes.BuyItem:FireServer("__RemoteGuardVictim", 50)
```

## 22. 🟨 MEDIUM: Playtest confirmed: price: -infinity

**Rule:** `MISSING_NUMERIC_VALIDATION` · **Remote:** `ReplicatedStorage.Remotes.BuyItem` · **Found by:** playtest attack

Invalid input was accepted and changed state: player.Backpack "" -> "Sword", player.leaderstats.Coins 100 -> 0

**Evidence**

```
player.Backpack: "" -> "Sword"
player.leaderstats.Coins: 100 -> 0
```

**Attack** `F01.A16_infinity_p2`: price: -infinity

```lua
game:GetService("ReplicatedStorage").Remotes.BuyItem:FireServer("Sword", -math.huge)
```

## 23. 🟨 MEDIUM: Acts without checking game state

**Rule:** `NO_STATE_CHECK` · **Remote:** `ReplicatedStorage.Remotes.DealDamage` · **Line:** 8 · **Found by:** static analysis

The handler changes stats, inventory or health but never checks the round/phase, whether the player is alive or owns the thing, cooldowns, or distance. Clients can fire it at any moment, including from menus, after death, or between rounds.

**Suggested fix:** Check game state before acting: the round/phase, that the character is alive, that the player owns/has unlocked the thing, cooldowns, and distance to the object. The client can fire any remote at any time.

## 24. 🟨 MEDIUM: Acts without checking game state

**Rule:** `NO_STATE_CHECK` · **Remote:** `ReplicatedStorage.Remotes.ClaimPlot` · **Line:** 9 · **Found by:** static analysis

The handler changes stats, inventory or health but never checks the round/phase, whether the player is alive or owns the thing, cooldowns, or distance. Clients can fire it at any moment, including from menus, after death, or between rounds.

**Suggested fix:** Check game state before acting: the round/phase, that the character is alive, that the player owns/has unlocked the thing, cooldowns, and distance to the object. The client can fire any remote at any time.

---

_Only audit games you own, in Studio playtests. RemoteGuard never connects to live servers._
