-- @remote ProcessReceipt
-- @kind Receipt
-- @expect RECEIPT_PLAYER_NOT_VERIFIED
-- Planted bug: the buyer is whoever last fired the StartPurchase remote, not the player on the receipt.
local MarketplaceService = game:GetService("MarketplaceService")
local DataStoreService = game:GetService("DataStoreService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local history = DataStoreService:GetDataStore("PurchaseHistory")
local GEM_PACKS = { [222001] = 50, [222002] = 300 }
local pendingBuyer = nil

ReplicatedStorage.Remotes.StartPurchase.OnServerEvent:Connect(function(player)
	pendingBuyer = player
end)

MarketplaceService.ProcessReceipt = function(receiptInfo)
	local gems = GEM_PACKS[receiptInfo.ProductId]
	local player = pendingBuyer
	if not gems or not player then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	local ok = pcall(function()
		history:UpdateAsync(receiptInfo.PurchaseId, function(seen)
			if seen then return nil end
			player.leaderstats.Gems.Value += gems
			return true
		end)
	end)
	if not ok then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	return Enum.ProductPurchaseDecision.PurchaseGranted
end
