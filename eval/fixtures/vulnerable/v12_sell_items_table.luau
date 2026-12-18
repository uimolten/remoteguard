-- @remote SellItems
-- @kind Event
-- @expect UNBOUNDED_TABLE, MISSING_TYPE_CHECK
-- @baseline {"Gem"}
-- Planted bug: duplicate names in one call sell one item many times.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local SELL_PRICES = { Gem = 50, Ore = 10 }
local last = {}

Remotes.SellItems.OnServerEvent:Connect(function(player, items)
	if last[player] and os.clock() - last[player] < 0.5 then return end
	last[player] = os.clock()
	local inventory = player:FindFirstChild("Inventory")
	for _, itemName in items do
		local price = SELL_PRICES[itemName]
		if price then
			player.leaderstats.Coins.Value += price
			local item = inventory:FindFirstChild(itemName)
			if item then item:Destroy() end
		end
	end
end)
