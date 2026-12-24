-- @remote TrainStat
-- @kind Event
-- @expect CLIENT_CHOSEN_MEMBER
-- @baseline "Strength"
local Remotes = game:GetService("ReplicatedStorage").Remotes
local last = {}
Remotes.TrainStat.OnServerEvent:Connect(function(player, stat)
	if typeof(stat) ~= "string" then return end
	if os.clock() - (last[player] or 0) < 1 then return end
	last[player] = os.clock()
	local value = player.leaderstats:FindFirstChild(stat)
	if value then
		value.Value += 1
	end
end)
