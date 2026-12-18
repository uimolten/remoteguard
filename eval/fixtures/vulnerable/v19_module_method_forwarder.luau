-- @remote BuyPotion
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE, MISSING_TYPE_CHECK
-- @baseline "Heal", 1
-- Planted bug: a ModuleScript wires the remote to a method; the quantity can be negative.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Remotes = ReplicatedStorage:WaitForChild("Remotes")

local Shop = {}
Shop.Prices = { Heal = 20, Speed = 35 }
Shop.LastBuy = {}

function Shop:onBuy(player, potionId, quantity)
	if typeof(potionId) ~= "string" then return end
	if self.LastBuy[player] and os.clock() - self.LastBuy[player] < 0.5 then return end
	self.LastBuy[player] = os.clock()
	local price = self.Prices[potionId]
	if not price then return end
	local cost = price * quantity
	local coins = player.leaderstats.Coins
	if coins.Value < cost then return end
	coins.Value -= cost
	player:SetAttribute(potionId .. "Potions", (player:GetAttribute(potionId .. "Potions") or 0) + quantity)
end

function Shop.init()
	Remotes.BuyPotion.OnServerEvent:Connect(function(player, potionId, quantity)
		Shop:onBuy(player, potionId, quantity)
	end)
end

return Shop
