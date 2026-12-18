-- @path Workspace.Shop.BuyButton.Script
-- @class Script
-- @expect INTERACTION_NO_DISTANCE_CHECK
-- Held-out v2: a ClickDetector shop button that charges and gives a tool with no range check on the server.
local button = script.Parent
local tool = game:GetService("ServerStorage").Tools.Sword

button.ClickDetector.MouseClick:Connect(function(player)
	local coins = player.leaderstats.Coins
	if coins.Value < 100 then return end
	coins.Value -= 100
	tool:Clone().Parent = player.Backpack
end)
