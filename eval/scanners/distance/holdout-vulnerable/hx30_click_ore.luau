-- @path ServerScriptService.Mining
-- @expect INTERACTION_NO_DISTANCE_CHECK
for _, ore in workspace.Ores:GetChildren() do
	ore.ClickDetector.MouseClick:Connect(function(plr)
		plr.leaderstats.Ore.Value += 1
		ore:Destroy()
	end)
end
