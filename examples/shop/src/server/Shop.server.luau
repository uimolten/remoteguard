-- Demo: the eval fixture v01 (a shop remote that trusts the price the client sends).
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
