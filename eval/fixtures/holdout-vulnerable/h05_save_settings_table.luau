-- @remote SaveSettings
-- @kind Event
-- @expect UNBOUNDED_TABLE
-- @baseline { music = true }
-- Held-out: stores the client's table straight into a DataStore.
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("Settings")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local lastSave = {}

Remotes.SaveSettings.OnServerEvent:Connect(function(player, settings)
	if typeof(settings) ~= "table" then return end
	if lastSave[player] and os.clock() - lastSave[player] < 10 then return end
	lastSave[player] = os.clock()
	pcall(function()
		store:SetAsync("settings_" .. player.UserId, settings)
	end)
end)
