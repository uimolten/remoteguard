-- @remote SetSpeed
-- @kind Event
-- @expect MISSING_NUMERIC_VALIDATION, MISSING_TYPE_CHECK
-- @baseline 20
-- Planted bug: client sets its own WalkSpeed with no bounds.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")

Remotes.SetSpeed.OnServerEvent:Connect(function(player, speed)
	local character = player.Character
	if not character then return end
	local humanoid = character:FindFirstChildOfClass("Humanoid")
	humanoid.WalkSpeed = speed
end)
