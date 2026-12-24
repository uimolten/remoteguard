-- @path ServerScriptService.Shop
-- @expect CHECK_THEN_WAIT
local Remotes = game:GetService("ReplicatedStorage").Remotes
local Data = require(game:GetService("ServerScriptService").PlayerData)
local PRICES = { Sword = 100 }

Remotes.Buy.OnServerInvoke = function(player, itemId)
	local price = typeof(itemId) == "string" and PRICES[itemId]
	if not price then return false end
	local data = Data.get(player)
	if data.Coins < price then return false end
	task.wait(0.5) -- opening animation
	data.Coins -= price
	table.insert(data.Items, itemId)
	return true
end
