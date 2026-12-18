-- @path Workspace.Door.Script
-- @class Script
-- Safe: a door script inside a model, with a tiny string.char.
local TweenService = game:GetService("TweenService")
local door = script.Parent:WaitForChild("Panel")
local prompt = door:WaitForChild("ProximityPrompt")
local open = false
local label = string.char(72, 105)
prompt.Triggered:Connect(function()
	open = not open
	TweenService:Create(door, TweenInfo.new(0.5), { Transparency = open and 0.8 or 0 }):Play()
	door.CanCollide = not open
	print(label)
end)
