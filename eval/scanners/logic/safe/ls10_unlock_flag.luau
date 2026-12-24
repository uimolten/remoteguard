-- @path ServerScriptService.Shop
-- The flag is looked at again after the wait, so two calls can't both pay out.
local claimed = {}
game.ReplicatedStorage.Claim.OnServerEvent:Connect(function(player)
	if claimed[player] then return end
	task.wait(1)
	if claimed[player] then return end
	claimed[player] = true
	player.leaderstats.Coins.Value += 100
end)
