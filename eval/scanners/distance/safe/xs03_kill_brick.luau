-- @path Workspace.Lava.Script
-- @class Script
-- Safe: a kill brick only hurts whoever touches it.
script.Parent.Touched:Connect(function(hit)
	local humanoid = hit.Parent and hit.Parent:FindFirstChildOfClass("Humanoid")
	if humanoid then
		humanoid.Health = 0
	end
end)
