-- @path ServerScriptService.Forge
local forge = game.ReplicatedStorage.Forge
forge.OnServerEvent:Connect(function(plr)
	local wallet = plr.leaderstats.Gold
	if wallet.Value < 500 then return end
	wallet.Value -= 500
	task.wait(2)
	game.ServerStorage.Blades.Katana:Clone().Parent = plr.Backpack
end)
