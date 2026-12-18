-- @remote BuyGemsSafe
-- @kind Function
-- @baseline 1
-- Safe: Knit client method with type, NaN, integer and range checks, a balance check and a cooldown.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Knit = require(ReplicatedStorage.Packages.Knit)

local ShopService = Knit.CreateService({ Name = "ShopService", Client = {} })
ShopService.Profiles = {}
ShopService.LastBuy = {}
local GEM_COST = 10

function ShopService.Client:BuyGemsSafe(player, amount)
	if typeof(amount) ~= "number" or amount ~= amount or amount % 1 ~= 0 then return false end
	if amount < 1 or amount > 100 then return false end
	local last = self.Server.LastBuy[player]
	if last and os.clock() - last < 0.5 then return false end
	self.Server.LastBuy[player] = os.clock()
	local profile = self.Server.Profiles[player]
	if not profile then return false end
	local data = profile.Data
	local cost = amount * GEM_COST
	if data.Coins < cost then return false end
	data.Coins -= cost
	data.Gems += amount
	return true
end

return ShopService
