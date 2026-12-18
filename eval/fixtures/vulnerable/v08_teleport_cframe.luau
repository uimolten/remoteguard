-- @remote Teleport
-- @kind Event
-- @expect MISSING_TYPE_CHECK, MISSING_NUMERIC_VALIDATION
-- @baseline CFrame.new(0, 10, 0)
-- Planted bug: client picks any CFrame, including NaN.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")

Remotes.Teleport.OnServerEvent:Connect(function(player, cf)
	local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
	if root then
		root.CFrame = cf
	end
end)
