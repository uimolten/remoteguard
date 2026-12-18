-- @remote ProcessReceipt
-- @kind Receipt
-- @expect RECEIPT_GRANTED_BEFORE_SAVE
-- Planted bug: the save runs in task.spawn, so PurchaseGranted is returned before (and even if) it fails.
local MarketplaceService = game:GetService("MarketplaceService")
local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")
local coinStore = DataStoreService:GetDataStore("Coins")
local PRODUCTS = { [123456] = 500, [123457] = 2000 }
local granted = {}

local function processReceipt(receiptInfo)
	if granted[receiptInfo.PurchaseId] then
		return Enum.ProductPurchaseDecision.PurchaseGranted
	end
	local amount = PRODUCTS[receiptInfo.ProductId]
	local player = Players:GetPlayerByUserId(receiptInfo.PlayerId)
	if not amount or not player then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	player.leaderstats.Coins.Value += amount
	task.spawn(function()
		coinStore:IncrementAsync("coins_" .. player.UserId, amount)
	end)
	granted[receiptInfo.PurchaseId] = true
	return Enum.ProductPurchaseDecision.PurchaseGranted
end

MarketplaceService.ProcessReceipt = processReceipt
