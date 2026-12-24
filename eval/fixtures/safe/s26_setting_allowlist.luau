-- @remote SetSetting
-- @kind Event
-- @expect 
-- @baseline "Music", true
local Remotes = game:GetService("ReplicatedStorage").Remotes
local Data = require(game:GetService("ServerScriptService").Data)
local ALLOWED = { Music = true, Shadows = true }
local last = {}
Remotes.SetSetting.OnServerEvent:Connect(function(player, key, value)
	if typeof(key) ~= "string" or typeof(value) ~= "boolean" then return end
	if not ALLOWED[key] then return end
	local now = os.clock()
	if now - (last[player] or 0) < 0.2 then return end
	last[player] = now
	Data.get(player).Settings[key] = value
end)
