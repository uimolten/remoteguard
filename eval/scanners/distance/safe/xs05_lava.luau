-- @path Workspace.Lava.Script
script.Parent.Touched:Connect(function(hit)
	local hum = hit.Parent and hit.Parent:FindFirstChildOfClass("Humanoid")
	if hum then hum:TakeDamage(100) end
end)
