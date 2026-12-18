-- @path Workspace.Armory.WeaponRack.Script
-- @class Script
-- @expect INTERACTION_NO_DISTANCE_CHECK
-- Planted: a ClickDetector hands out a weapon to whoever clicks, from any distance.
local ServerStorage = game:GetService("ServerStorage")
script.Parent.ClickDetector.MouseClick:Connect(function(player)
	local sword = ServerStorage.Weapons.Sword:Clone()
	sword.Parent = player.Backpack
end)
