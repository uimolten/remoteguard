-- @remote BindReceiptHandler
-- @kind Receipt
-- @expect RECEIPT_NO_PRODUCT_CHECK
-- @baseline 
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, function(receipt)
	local player = Players:GetPlayerByUserId(receipt.PlayerId)
	if not player then return Enum.ReceiptDecision.NotProcessedYet end
	player.leaderstats.Coins.Value += 1000
	return Enum.ReceiptDecision.Processed
end)
