-- @path StarterPack.Sword.Server
-- @expect TOOL_TOUCH_DAMAGE
local tool = script.Parent
local handle = tool:WaitForChild("Handle")
local function onTouched(hit)
	local hum = hit.Parent and hit.Parent:FindFirstChildOfClass("Humanoid")
	if hum then hum:TakeDamage(25) end
end
handle.Touched:Connect(onTouched)
