-- @path ServerScriptService.Load
-- @class Script
-- @expect DS_NO_PCALL
-- Held-out v2: GetAsync without pcall; a DataStore outage errors the join handler.
local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local levels = DataStoreService:GetDataStore("Levels")

Players.PlayerAdded:Connect(function(player)
	local level = levels:GetAsync(tostring(player.UserId)) or 1
	player:SetAttribute("Level", level)
end)
