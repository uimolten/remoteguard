-- Sell items. The client says which item and how many: the server checks they own that many and decides the payout.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local RemoteValidator = require(ServerScriptService.RemoteGuard.RemoteValidator)
local RateLimiter = require(ServerScriptService.RemoteGuard.RateLimiter)

local remote = ReplicatedStorage.Remotes.SellItem -- RemoteFunction
local limiter = RateLimiter.new(2, 4)
local MAX_PER_SALE = 100

-- TODO: what one of each item sells for
local SELL_VALUE = {
	Wood = 2,
	Stone = 5,
}

remote.OnServerInvoke = function(player: Player, itemId: any, amount: any)
	if not limiter:allow(player) then return false, "Slow down" end
	if not RemoteValidator.oneOf(itemId, SELL_VALUE) then return false, "Unknown item" end
	-- whole number from 1 up: rejects negatives, fractions, NaN and infinity
	if not RemoteValidator.number(amount, 1, MAX_PER_SALE, true) then return false, "Bad amount" end

	-- TODO: this example keeps items as IntValues in player.Inventory; use your own data
	local inventory = player:FindFirstChild("Inventory")
	local owned = inventory and inventory:FindFirstChild(itemId)
	local leaderstats = player:FindFirstChild("leaderstats")
	local coins = leaderstats and leaderstats:FindFirstChild("Coins")
	if not owned or not coins then return false, "Nothing to sell" end
	if owned.Value < amount then return false, "You don't have that many" end

	owned.Value -= amount
	coins.Value += SELL_VALUE[itemId] * amount
	return true
end
