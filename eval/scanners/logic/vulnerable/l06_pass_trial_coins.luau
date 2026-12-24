-- @path ServerScriptService.Vip
-- @expect PASS_TRIAL_SAVED
local MarketplaceService = game:GetService("MarketplaceService")
local PlayerData = require(game:GetService("ServerScriptService").PlayerData)

game:GetService("Players").PlayerAdded:Connect(function(player)
	local ok, owns = pcall(function()
		return MarketplaceService:UserOwnsGamePassAsync(player.UserId, 555)
	end)
	local data = PlayerData.get(player)
	if ok and owns and not data.GotVipBonus then
		data.GotVipBonus = true
		data.Coins += 5000
	end
end)
