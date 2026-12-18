-- @path Workspace.Chest.Script
-- @class Script
-- @expect
-- Held-out v2 safe: a chest prompt that re-checks distance on the server and only opens once per player.
local chest = script.Parent
local prompt = chest.ProximityPrompt
local opened = {}

prompt.Triggered:Connect(function(player)
	local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
	if not root or (root.Position - chest.Position).Magnitude > prompt.MaxActivationDistance + 4 then return end
	if opened[player.UserId] then return end
	opened[player.UserId] = true
	player.leaderstats.Coins.Value += 25
end)
