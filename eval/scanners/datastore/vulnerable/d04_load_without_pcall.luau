-- @path ServerScriptService.Settings
-- @class Script
-- @expect DS_NO_PCALL
-- Planted: a settings load that errors the whole handler when DataStores are down.
local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local settingsStore = DataStoreService:GetDataStore("Settings")
Players.PlayerAdded:Connect(function(player)
	local saved = settingsStore:GetAsync("settings_" .. player.UserId)
	player:SetAttribute("Music", saved and saved.music or true)
end)
