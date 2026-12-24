-- @path ServerScriptService.Products
-- @expect PURCHASE_SIGNAL_TRUSTED
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")

MarketplaceService.PromptProductPurchaseFinished:Connect(function(userId, productId, purchased)
	local player = Players:GetPlayerByUserId(userId)
	if purchased and player and productId == 111 then
		player.leaderstats.Coins.Value += 1000
	end
end)
