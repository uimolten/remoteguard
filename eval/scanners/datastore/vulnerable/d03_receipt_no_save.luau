-- @path ServerScriptService.Shop
-- @class Script
-- @expect RECEIPT_GRANTED_BEFORE_SAVE, RECEIPT_NO_PRODUCT_CHECK
-- Planted: ProcessReceipt grants and reports success without saving or checking the product.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
MarketplaceService.ProcessReceipt = function(info)
	local player = Players:GetPlayerByUserId(info.PlayerId)
	if not player then return Enum.ProductPurchaseDecision.NotProcessedYet end
	player.leaderstats.Gems.Value += 100
	return Enum.ProductPurchaseDecision.PurchaseGranted
end
