-- @path StarterPlayer.StarterPlayerScripts.AdminPanel
-- @class LocalScript
-- @expect EXPOSED_ADMIN_LIST
-- Planted: admin list and admin check on the client.
local Players = game:GetService("Players")
local ADMINS = { 11111111, 22222222, 33333333 }
local player = Players.LocalPlayer
if table.find(ADMINS, player.UserId) then
	player.PlayerGui:WaitForChild("AdminPanel").Enabled = true
end
