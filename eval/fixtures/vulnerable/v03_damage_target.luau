-- @remote DealDamage
-- @kind Event
-- @expect CLIENT_INSTANCE_TRUST, TRUSTED_CLIENT_VALUE
-- @baseline workspace.__RemoteGuardVictim, 10
-- Planted bug: client chooses the victim and the damage.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")

Remotes.DealDamage.OnServerEvent:Connect(function(player, target, damage)
	local humanoid = target:FindFirstChildOfClass("Humanoid")
	if humanoid then
		humanoid:TakeDamage(damage)
	end
end)
