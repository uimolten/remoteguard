-- @remote DealDamage
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE
-- @baseline { target = workspace.Dummy, damage = 10 }
local rs = game:GetService("ReplicatedStorage")
rs.Remotes.DealDamage.OnServerEvent:Connect(function(attacker, hitInfo)
	local model = hitInfo.target
	local humanoid = model and model:FindFirstChild("Humanoid")
	if humanoid and humanoid.Health > 0 then
		humanoid.Health -= hitInfo.damage
	end
end)
