-- @remote SetSetting
-- @kind Event
-- @baseline "Music", true
-- Safe: whitelisted setting names, boolean values, rate limited, only touches the caller.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local ALLOWED_SETTINGS = { Music = true, Sfx = true, ShowTips = true }
local lastChange = {}

Remotes.SetSetting.OnServerEvent:Connect(function(player, settingName, enabled)
	if lastChange[player] and os.clock() - lastChange[player] < 0.2 then return end
	lastChange[player] = os.clock()
	if typeof(settingName) ~= "string" or not ALLOWED_SETTINGS[settingName] then return end
	if typeof(enabled) ~= "boolean" then return end
	player:SetAttribute("Setting_" .. settingName, enabled)
end)
