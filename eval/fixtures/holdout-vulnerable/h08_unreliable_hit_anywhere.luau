-- @remote SwordHit
-- @kind Event
-- @expect MISSING_DISTANCE_CHECK
-- @baseline workspace
-- Held-out v2: UnreliableRemoteEvent hit report. Typed and rate-limited, but the victim can be anywhere.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local SwordHit: UnreliableRemoteEvent = ReplicatedStorage.Remotes.SwordHit

local cooldown = {}

SwordHit.OnServerEvent:Connect(function(player, victimModel)
	local now = os.clock()
	if cooldown[player] and now - cooldown[player] < 0.4 then return end
	cooldown[player] = now
	if typeof(victimModel) ~= "Instance" or not victimModel:IsA("Model") then return end
	if victimModel == player.Character then return end
	local humanoid = victimModel:FindFirstChildOfClass("Humanoid")
	if humanoid and humanoid.Health > 0 then
		humanoid:TakeDamage(20)
	end
end)
