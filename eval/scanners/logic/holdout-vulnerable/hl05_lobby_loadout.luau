-- @path ServerScriptService.MatchStart
-- @expect TELEPORT_DATA_TRUSTED
local function onJoin(plr)
	local joinData = plr:GetJoinData()
	local info = joinData.TeleportData
	if not info then return end
	local stats = Instance.new("Folder")
	stats.Name = "leaderstats"
	local cash = Instance.new("IntValue")
	cash.Name = "Cash"
	cash.Value = info.Cash or 0
	cash.Parent = stats
	stats.Parent = plr
end
game.Players.PlayerAdded:Connect(onJoin)
