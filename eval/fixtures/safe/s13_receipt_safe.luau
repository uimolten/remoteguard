-- @remote ProcessReceipt
-- @kind Receipt
-- Safe: product table, buyer from the receipt, purchase history saved with UpdateAsync in pcall before PurchaseGranted.
local MarketplaceService = game:GetService("MarketplaceService")
local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")
local purchaseHistory = DataStoreService:GetDataStore("PurchaseHistory")

local PRODUCTS = {
	[123456] = function(player) player.leaderstats.Coins.Value += 500 end,
	[123457] = function(player) player.leaderstats.Coins.Value += 2000 end,
}

MarketplaceService.ProcessReceipt = function(receiptInfo)
	local grant = PRODUCTS[receiptInfo.ProductId]
	local player = Players:GetPlayerByUserId(receiptInfo.PlayerId)
	if not grant or not player then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	local key = receiptInfo.PlayerId .. "_" .. receiptInfo.PurchaseId
	local ok, err = pcall(function()
		purchaseHistory:UpdateAsync(key, function(alreadyGranted)
			if alreadyGranted then return nil end
			grant(player)
			return true
		end)
	end)
	if not ok then
		warn("ProcessReceipt save failed:", err)
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	return Enum.ProductPurchaseDecision.PurchaseGranted
end
