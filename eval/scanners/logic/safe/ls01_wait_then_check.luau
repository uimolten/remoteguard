-- @path ServerScriptService.Shop
local Remotes = game:GetService("ReplicatedStorage").Remotes
local Data = require(game:GetService("ServerScriptService").PlayerData)
local PRICES = { Sword = 100 }
Remotes.Buy.OnServerInvoke = function(player, itemId)
	local price = typeof(itemId) == "string" and PRICES[itemId]
	if not price then return false end
	task.wait(0.5)
	local data = Data.get(player)
	if data.Coins < price then return false end
	data.Coins -= price
	table.insert(data.Items, itemId)
	return true
end
