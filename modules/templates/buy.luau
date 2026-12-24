-- Buy an item. The client sends only the item id: the server decides the price and checks the balance.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local RemoteValidator = require(ServerScriptService.RemoteGuard.RemoteValidator)
local RateLimiter = require(ServerScriptService.RemoteGuard.RateLimiter)

local remote = ReplicatedStorage.Remotes.BuyItem -- RemoteFunction
local limiter = RateLimiter.new(2, 4) -- calls per second, burst

-- TODO: your items. Never read a price from the client.
local PRICES = {
	Sword = 100,
	Shield = 150,
}

-- TODO: put the item where your game keeps it (inventory data, Backpack, ...)
local function giveItem(player: Player, itemId: string)
	player:SetAttribute("Owns" .. itemId, true)
end

remote.OnServerInvoke = function(player: Player, itemId: any)
	if not limiter:allow(player) then return false, "Slow down" end
	if not RemoteValidator.oneOf(itemId, PRICES) then return false, "Unknown item" end
	if player:GetAttribute("Owns" .. itemId) then return false, "Already owned" end

	local leaderstats = player:FindFirstChild("leaderstats")
	local coins = leaderstats and leaderstats:FindFirstChild("Coins")
	if not coins then return false, "Still loading" end

	-- check and subtract with nothing that waits in between
	local price = PRICES[itemId]
	if coins.Value < price then return false, "Not enough coins" end
	coins.Value -= price
	giveItem(player, itemId)
	return true
end
