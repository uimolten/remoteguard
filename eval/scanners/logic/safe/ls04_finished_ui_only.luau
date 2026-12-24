-- @path ServerScriptService.Products
local MarketplaceService = game:GetService("MarketplaceService")
local closeUi = game:GetService("ReplicatedStorage").ClosePurchaseUi
MarketplaceService.PromptProductPurchaseFinished:Connect(function(userId, productId, purchased)
	local player = game:GetService("Players"):GetPlayerByUserId(userId)
	if player then
		closeUi:FireClient(player, productId, purchased)
	end
end)
