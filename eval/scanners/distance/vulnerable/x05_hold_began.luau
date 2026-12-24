-- @path ServerScriptService.Safe
-- @expect INTERACTION_NO_DISTANCE_CHECK
local prompt = workspace.Safe.Door.ProximityPrompt
prompt.PromptButtonHoldEnded:Connect(function(player)
	player.leaderstats.Cash.Value += 500
end)
