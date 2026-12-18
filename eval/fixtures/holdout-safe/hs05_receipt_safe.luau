-- @remote ProcessReceipt
-- @kind Receipt
-- @expect
-- Held-out v2 safe: product table, player check, purchase id dedupe, save before granting.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("PlayerData")

local PRODUCTS = {
	[1234567] = function(data) data.coins += 500 end,
	[1234568] = function(data) data.coins += 3000 end,
}

MarketplaceService.ProcessReceipt = function(receipt)
	local grant = PRODUCTS[receipt.ProductId]
	if not grant then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	local player = Players:GetPlayerByUserId(receipt.PlayerId)
	if not player then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	local ok = pcall(function()
		store:UpdateAsync("player_" .. receipt.PlayerId, function(data)
			data = data or { coins = 0, receipts = {} }
			if data.receipts[receipt.PurchaseId] then return data end
			grant(data)
			data.receipts[receipt.PurchaseId] = true
			return data
		end)
	end)
	if not ok then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	return Enum.ProductPurchaseDecision.PurchaseGranted
end
