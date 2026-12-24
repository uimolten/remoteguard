-- @remote UpgradeStat
-- @kind Event
-- @expect CLIENT_CHOSEN_MEMBER
-- @baseline "Strength"
local Remotes = game:GetService("ReplicatedStorage").Remotes
local last = {}
Remotes.UpgradeStat.OnServerEvent:Connect(function(player, stat)
	if typeof(stat) ~= "string" or #stat > 30 then return end
	if os.clock() - (last[player] or 0) < 1 then return end
	last[player] = os.clock()
	local leaderstats = player:FindFirstChild("leaderstats")
	leaderstats[stat].Value += 1
end)
