-- @path StarterPlayer.StarterCharacterScripts.Sprint
-- @class LocalScript
-- Safe: ordinary client movement code; reads WalkSpeed but punishes nobody.
local UserInputService = game:GetService("UserInputService")
local humanoid = script.Parent:WaitForChild("Humanoid")

UserInputService.InputBegan:Connect(function(input, processed)
	if processed then return end
	if input.KeyCode == Enum.KeyCode.LeftShift and humanoid.WalkSpeed < 24 then
		humanoid.WalkSpeed = 24
	end
end)
UserInputService.InputEnded:Connect(function(input)
	if input.KeyCode == Enum.KeyCode.LeftShift then
		humanoid.WalkSpeed = 16
	end
end)
