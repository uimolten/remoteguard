-- @remote SaveSettingsSafe
-- @kind Event
-- @baseline { music = true }
-- Safe: only known boolean settings are copied; the key is built from the server-side UserId.
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("Settings")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local ALLOWED = { music = true, sfx = true, shadows = true }
local lastSave = {}

Remotes.SaveSettingsSafe.OnServerEvent:Connect(function(player, settings)
	if typeof(settings) ~= "table" then return end
	if lastSave[player] and os.clock() - lastSave[player] < 10 then return end
	lastSave[player] = os.clock()
	local clean = {}
	for name in ALLOWED do
		if typeof(settings[name]) == "boolean" then
			clean[name] = settings[name]
		end
	end
	pcall(function()
		store:UpdateAsync("settings_" .. player.UserId, function()
			return clean
		end)
	end)
end)
