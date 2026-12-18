-- @remote SellOre
-- @kind Function
-- @expect TRUSTED_CLIENT_VALUE
-- @baseline "Iron", 5
-- Held-out v2: Knit service; the client says how much ore it sold and the server pays for that many.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Knit = require(ReplicatedStorage.Packages.Knit)

local ORE_VALUE = { Iron = 5, Gold = 25, Diamond = 100 }

local MiningService = Knit.CreateService({
	Name = "MiningService",
	Client = {},
})

function MiningService.Client:SellOre(player, oreName, count)
	if typeof(oreName) ~= "string" or typeof(count) ~= "number" then
		return false
	end
	local value = ORE_VALUE[oreName]
	if not value then
		return false
	end
	local cash = player.leaderstats.Cash
	cash.Value += value * count
	return true
end

return MiningService
