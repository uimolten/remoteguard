-- @path ServerScriptService.Data
-- @class Script
-- @expect DS_SETASYNC_PLAYER_DATA, DS_NO_PCALL, DS_NO_BINDTOCLOSE, DS_NO_SESSION_LOCK
-- Planted: the classic tutorial data script.
local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("PlayerData")

Players.PlayerAdded:Connect(function(player)
	local stats = Instance.new("Folder")
	stats.Name = "leaderstats"
	stats.Parent = player
	local coins = Instance.new("IntValue")
	coins.Name = "Coins"
	coins.Parent = stats
	coins.Value = store:GetAsync("coins_" .. player.UserId) or 0
end)

Players.PlayerRemoving:Connect(function(player)
	store:SetAsync("coins_" .. player.UserId, player.leaderstats.Coins.Value)
end)
