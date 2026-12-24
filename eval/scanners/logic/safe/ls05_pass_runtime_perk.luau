-- @path ServerScriptService.Vip
local MarketplaceService = game:GetService("MarketplaceService")
game:GetService("Players").PlayerAdded:Connect(function(player)
	local ok, owns = pcall(function()
		return MarketplaceService:UserOwnsGamePassAsync(player.UserId, 555)
	end)
	player:SetAttribute("Vip", ok and owns)
end)
