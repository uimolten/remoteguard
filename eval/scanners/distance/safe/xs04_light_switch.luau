-- @path Workspace.House.LightSwitch.Script
-- @class Script
-- Safe: a cosmetic light switch.
local light = script.Parent.Parent:WaitForChild("Lamp"):WaitForChild("PointLight")
script.Parent.ClickDetector.MouseClick:Connect(function()
	light.Enabled = not light.Enabled
end)
