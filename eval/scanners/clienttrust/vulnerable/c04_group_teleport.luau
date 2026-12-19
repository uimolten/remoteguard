-- @path StarterGui.Menu.StaffRoom.LocalScript
-- @class LocalScript
-- @expect CLIENT_SIDE_GATE
-- Planted: staff room access is a client-side group rank check followed by a client-side teleport.
local Players = game:GetService("Players")
local player = Players.LocalPlayer
local GROUP_ID = 1234567

script.Parent.MouseButton1Click:Connect(function()
	if player:GetRankInGroup(GROUP_ID) >= 200 then
		local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
		if root then
			root.CFrame = workspace.StaffRoom.Spawn.CFrame + Vector3.new(0, 3, 0)
		end
	end
end)
