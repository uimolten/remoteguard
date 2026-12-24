-- @remote SellFish
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE
-- @baseline 5
local Remotes = game:GetService("ReplicatedStorage").Remotes
local function onServer(name, callback)
	Remotes[name].OnServerEvent:Connect(function(player, ...)
		callback(player, ...)
	end)
end

local function addCoins(player, howMany)
	player.leaderstats.Coins.Value += howMany
end

onServer("SellFish", function(player, count)
	addCoins(player, count * 10)
end)
