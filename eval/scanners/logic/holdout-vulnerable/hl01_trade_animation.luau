-- @path ServerScriptService.Forge
-- @expect CHECK_THEN_WAIT
local forge = game.ReplicatedStorage.Forge
forge.OnServerEvent:Connect(function(plr)
	local wallet = plr.leaderstats.Gold
	if wallet.Value >= 500 then
		plr.Character.Humanoid.WalkSpeed = 0
		wait(2)
		wallet.Value = wallet.Value - 500
		game.ServerStorage.Blades.Katana:Clone().Parent = plr.Backpack
		plr.Character.Humanoid.WalkSpeed = 16
	end
end)
