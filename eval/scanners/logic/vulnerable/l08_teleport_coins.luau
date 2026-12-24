-- @path ServerScriptService.Arrive
-- @expect TELEPORT_DATA_TRUSTED
local Players = game:GetService("Players")
Players.PlayerAdded:Connect(function(player)
	local data = player:GetJoinData().TeleportData
	if data and data.coins then
		player:WaitForChild("leaderstats").Coins.Value = data.coins
	end
end)
