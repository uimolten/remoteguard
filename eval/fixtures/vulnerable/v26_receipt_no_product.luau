-- @remote ProcessReceipt
-- @kind Receipt
-- @expect RECEIPT_NO_PRODUCT_CHECK, RECEIPT_GRANTED_BEFORE_SAVE
-- Planted bug: every developer product grants the 1,000-coin pack, and nothing is saved before PurchaseGranted.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")

MarketplaceService.ProcessReceipt = function(receiptInfo)
	local player = Players:GetPlayerByUserId(receiptInfo.PlayerId)
	if not player then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	player.leaderstats.Coins.Value += 1000
	return Enum.ProductPurchaseDecision.PurchaseGranted
end
