-- @path StarterPlayer.StarterPlayerScripts.AdminPanel
-- @class LocalScript
-- @expect EXPOSED_ADMIN_LIST
-- Held-out v2: the admin list lives in a LocalScript that decides who sees the admin panel.
local Players = game:GetService("Players")
local player = Players.LocalPlayer

local Admins = {
	[1029384756] = true,
	[5647382910] = true,
	[1122334455] = true,
}

if Admins[player.UserId] then
	player.PlayerGui:WaitForChild("AdminPanel").Enabled = true
end
