-- @path Workspace.Chests.GoldChest.Script
-- @class Script
-- Safe: chest prompt with a distance check and a per-player cooldown.
local prompt = script.Parent:WaitForChild("ProximityPrompt")
local chest = script.Parent
local opened = {}
prompt.Triggered:Connect(function(player)
	if player:DistanceFromCharacter(chest.Position) > prompt.MaxActivationDistance + 2 then return end
	if opened[player] and os.clock() - opened[player] < 60 then return end
	opened[player] = os.clock()
	player.leaderstats.Coins.Value += 250
end)
