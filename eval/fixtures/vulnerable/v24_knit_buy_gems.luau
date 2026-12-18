-- @remote BuyGems
-- @kind Function
-- @expect TRUSTED_CLIENT_VALUE, MISSING_AFFORDABILITY_CHECK
-- @baseline 1
-- Planted bug: a Knit service client method trusts the amount and never checks the coin balance.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Knit = require(ReplicatedStorage.Packages.Knit)

local ShopService = Knit.CreateService({ Name = "ShopService", Client = {} })
ShopService.Profiles = {}
ShopService.LastBuy = {}

function ShopService.Client:BuyGems(player, amount)
	local last = self.Server.LastBuy[player]
	if last and os.clock() - last < 0.5 then return false end
	self.Server.LastBuy[player] = os.clock()
	local data = self.Server.Profiles[player].Data
	data.Coins -= amount * 10
	data.Gems += amount
	return true
end

return ShopService
