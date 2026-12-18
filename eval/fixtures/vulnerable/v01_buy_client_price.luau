-- @remote BuyItem
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE, MISSING_TYPE_CHECK, NO_RATE_LIMIT
-- @baseline "Sword", 50
-- Planted bug: the client sends the price.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local ServerStorage = game:GetService("ServerStorage")

Remotes.BuyItem.OnServerEvent:Connect(function(player, itemName, price)
	local coins = player.leaderstats.Coins
	if coins.Value >= price then
		coins.Value = coins.Value - price
		local tool = ServerStorage.Items:FindFirstChild(itemName)
		if tool then
			tool:Clone().Parent = player.Backpack
		end
	end
end)
