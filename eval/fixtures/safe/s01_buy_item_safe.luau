-- @remote BuyItemSafe
-- @kind Event
-- @baseline "Sword"
-- Safe: server-side price table, type + length check, balance check, per-player cooldown.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local ServerStorage = game:GetService("ServerStorage")
local Players = game:GetService("Players")
local PRICES = { Sword = 50, Shield = 75 }
local lastPurchase: { [Player]: number } = {}

Remotes.BuyItemSafe.OnServerEvent:Connect(function(player, itemName)
	if typeof(itemName) ~= "string" or #itemName > 32 then return end
	local now = os.clock()
	if lastPurchase[player] and now - lastPurchase[player] < 0.5 then return end
	lastPurchase[player] = now

	local price = PRICES[itemName]
	if not price then return end
	local coins = player.leaderstats.Coins
	if coins.Value < price then return end
	coins.Value -= price
	local tool = ServerStorage.Items:FindFirstChild(itemName)
	if tool then
		tool:Clone().Parent = player.Backpack
	end
end)

Players.PlayerRemoving:Connect(function(player)
	lastPurchase[player] = nil
end)
