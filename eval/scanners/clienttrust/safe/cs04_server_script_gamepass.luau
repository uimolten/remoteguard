-- @path ServerScriptService.VipTools
-- @class Script
-- Safe: a server script checking the gamepass is the right place; client-trust rules skip server code.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local ServerStorage = game:GetService("ServerStorage")

Players.PlayerAdded:Connect(function(player)
	player.CharacterAdded:Connect(function()
		local ok, owns = pcall(MarketplaceService.UserOwnsGamePassAsync, MarketplaceService, player.UserId, 987654321)
		if ok and owns then
			ServerStorage.VipSword:Clone().Parent = player.Backpack
		end
	end)
end)
