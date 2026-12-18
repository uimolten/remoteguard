-- @remote ProcessReceipt
-- @kind Receipt
-- @expect RECEIPT_NO_PRODUCT_CHECK
-- Held-out v2: saves correctly, but any developer product (even a 5-Robux one) grants the VIP pack.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local purchases = DataStoreService:GetDataStore("Purchases")

MarketplaceService.ProcessReceipt = function(receipt)
	local player = Players:GetPlayerByUserId(receipt.PlayerId)
	if not player then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	local ok = pcall(function()
		purchases:UpdateAsync(tostring(receipt.PlayerId), function(data)
			data = data or { vip = false, history = {} }
			if data.history[receipt.PurchaseId] then return data end
			data.history[receipt.PurchaseId] = true
			data.vip = true
			return data
		end)
	end)
	if not ok then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	player:SetAttribute("VIP", true)
	return Enum.ProductPurchaseDecision.PurchaseGranted
end
