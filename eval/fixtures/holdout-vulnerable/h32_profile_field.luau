-- @remote UpdateProfile
-- @kind Event
-- @expect CLIENT_CHOSEN_MEMBER
-- @baseline "Bio", "hi"
local DataManager = require(script.Parent.DataManager)
local cooldowns = {}
game.ReplicatedStorage.Events.UpdateProfile.OnServerEvent:Connect(function(plr, field, newValue)
	if tick() - (cooldowns[plr] or 0) < 1 then
		return
	end
	cooldowns[plr] = tick()
	if type(field) ~= "string" then return end
	local profile = DataManager:GetProfile(plr)
	profile.Data[field] = newValue
end)
