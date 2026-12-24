-- @remote BindReceiptHandler
-- @kind Receipt
-- @expect 
-- @baseline 
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local Data = require(game:GetService("ServerScriptService").Data)
local COINS_1000 = 111222

MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, function(receipt)
	local player = Players:GetPlayerByUserId(receipt.PlayerId)
	if not player then return Enum.ReceiptDecision.NotProcessedYet end
	local data = Data.get(player)
	if data.Receipts[receipt.PurchaseId] then return Enum.ReceiptDecision.Processed end
	data.Coins += 1000
	data.Receipts[receipt.PurchaseId] = true
	local ok = pcall(function() Data.saveNow(player) end)
	if not ok then return Enum.ReceiptDecision.NotProcessedYet end
	return Enum.ReceiptDecision.Processed
end, { COINS_1000 })
