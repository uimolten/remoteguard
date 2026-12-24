-- @remote BindReceiptHandler
-- @kind Receipt
-- @expect RECEIPT_GRANTED_BEFORE_SAVE
-- @baseline 
local MPS = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local handlers = {
	[901] = function(plr) plr.leaderstats.Gems.Value += 100 end,
	[902] = function(plr) plr.leaderstats.Gems.Value += 600 end,
}
local function onReceipt(info)
	local plr = Players:GetPlayerByUserId(info.PlayerId)
	if not plr then
		return Enum.ReceiptDecision.NotProcessedYet
	end
	local fn = handlers[info.ProductId]
	if fn then
		fn(plr)
	end
	return Enum.ReceiptDecision.Processed
end
MPS:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, onReceipt)
