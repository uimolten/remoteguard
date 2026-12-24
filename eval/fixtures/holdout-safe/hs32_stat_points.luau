-- @remote SpendPoint
-- @kind Event
-- @expect 
-- @baseline "Strength"
local STATS = { "Strength", "Defense", "Speed" }
local debounce = {}
game.ReplicatedStorage.Remotes.SpendPoint.OnServerEvent:Connect(function(plr, statName)
	if debounce[plr] and os.clock() - debounce[plr] < 0.25 then return end
	debounce[plr] = os.clock()
	if not table.find(STATS, statName) then return end
	local stats = plr:FindFirstChild("Stats")
	if not stats or stats.Points.Value < 1 then return end
	stats.Points.Value -= 1
	stats[statName].Value += 1
end)
