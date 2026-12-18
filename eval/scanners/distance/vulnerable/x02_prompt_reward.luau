-- @path Workspace.Chests.GoldChest.Script
-- @class Script
-- @expect INTERACTION_NO_DISTANCE_CHECK
-- Planted: a chest prompt that pays out with no distance or cooldown check.
local prompt = script.Parent:WaitForChild("ProximityPrompt")
prompt.Triggered:Connect(function(player)
	player.leaderstats.Coins.Value += 250
end)
