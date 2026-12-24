-- @remote PrepareRebirth
-- @kind Event
-- @baseline { "cat" }
-- The client's choice is remembered until it is bought; no balance changes here.
local profiles, last = {}, {}
local function restore(data, intent)
	local count = intent.rebirths
	intent.rebirths = count
	data.pendingRebirth = intent
end
game.ReplicatedStorage.PrepareRebirth.OnServerEvent:Connect(function(player, intent)
	if os.clock() - (last[player] or 0) < 1 then return end
	last[player] = os.clock()
	if type(intent) ~= "table" or #intent > 5 then return end
	if player:GetAttribute("InRound") then return end
	restore(profiles[player], intent)
end)
