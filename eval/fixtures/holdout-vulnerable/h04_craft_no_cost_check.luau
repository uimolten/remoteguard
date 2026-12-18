-- @remote Craft
-- @kind Function
-- @expect MISSING_AFFORDABILITY_CHECK
-- @baseline "Plank"
-- Held-out: recipe lookup is server-side, but the material count is never checked.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local RECIPES = { Plank = { wood = 2 }, Torch = { wood = 1 } }
local lastCraft = {}

Remotes.Craft.OnServerInvoke = function(player, recipeName)
	if typeof(recipeName) ~= "string" then return false end
	local recipe = RECIPES[recipeName]
	if not recipe then return false end
	if lastCraft[player] and os.clock() - lastCraft[player] < 0.5 then return false end
	lastCraft[player] = os.clock()
	local wood = player.Materials.Wood
	wood.Value -= recipe.wood
	player.leaderstats.Points.Value += 1
	return true
end
