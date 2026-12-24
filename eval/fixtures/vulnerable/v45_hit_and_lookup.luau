-- @remote Swing
-- @kind Event
-- @expect CLIENT_INSTANCE_TRUST, MISSING_DISTANCE_CHECK
-- @baseline workspace:FindFirstChild("__RemoteGuardVictim")
local Remotes = game:GetService("ReplicatedStorage").Remotes
local last = {}
Remotes.Swing.OnServerEvent:Connect(function(player, target)
	if os.clock() - (last[player] or 0) < 0.4 then return end
	last[player] = os.clock()
	local humanoid = typeof(target) == "Instance" and target:FindFirstChildOfClass("Humanoid")
	if humanoid then
		humanoid:TakeDamage(20)
	end
end)
