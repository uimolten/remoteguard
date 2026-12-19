-- @path StarterPlayer.StarterPlayerScripts.VipDoor
-- @class LocalScript
-- @expect CLIENT_SIDE_GATE
-- Planted: the VIP door only opens on the client, and nothing on the server checks the pass.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local VIP_PASS = 123456789
local player = Players.LocalPlayer

local ok, owns = pcall(function()
	return MarketplaceService:UserOwnsGamePassAsync(player.UserId, VIP_PASS)
end)
if ok and owns then
	local door = workspace:WaitForChild("VIPRoom"):WaitForChild("Door")
	door.CanCollide = false
	door.Transparency = 0.6
end
