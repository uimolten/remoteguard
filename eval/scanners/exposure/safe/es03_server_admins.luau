-- @path ServerScriptService.Admin
-- @class Script
-- Safe: admin list on the server, checked on the server.
local Players = game:GetService("Players")
local ADMINS = { [11111111] = true, [22222222] = true }
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
Remotes.AdminKick.OnServerEvent:Connect(function(player, target)
	if not ADMINS[player.UserId] then return end
	if typeof(target) == "Instance" and target:IsA("Player") then
		target:Kick("Removed by an admin")
	end
end)
