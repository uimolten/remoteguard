-- @remote BuyEgg
-- @kind Function
-- @expect
-- @baseline "Common"
-- Held-out v2 safe: Knit method, server-side price, type check, rate limit, affordability.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Knit = require(ReplicatedStorage.Packages.Knit)

local EGG_PRICES = { Common = 100, Rare = 500 }
local lastBuy = {}

local PetService = Knit.CreateService({ Name = "PetService", Client = {} })

function PetService.Client:BuyEgg(player, eggName)
	local now = os.clock()
	if lastBuy[player] and now - lastBuy[player] < 0.5 then return false end
	lastBuy[player] = now
	if typeof(eggName) ~= "string" then return false end
	local price = EGG_PRICES[eggName]
	if not price then return false end
	local coins = player.leaderstats.Coins
	if coins.Value < price then return false end
	coins.Value -= price
	local egg = Instance.new("StringValue")
	egg.Name = eggName
	egg.Parent = player.Eggs
	return true
end

return PetService
