-- @path StarterPack.Axe.Damage
-- @expect TOOL_TOUCH_DAMAGE
local axe = script.Parent
local swinging = false
axe.Activated:Connect(function()
	swinging = true
	task.wait(0.4)
	swinging = false
end)
axe.Handle.Touched:Connect(function(part)
	if not swinging then return end
	local victim = part.Parent:FindFirstChild("Humanoid")
	if victim then
		victim.Health -= 35
	end
end)
