-- @path ServerScriptService.Bundles
-- @expect PURCHASE_SIGNAL_TRUSTED
local mps = game:GetService("MarketplaceService")
local inventory = require(script.Parent.Inventory)
mps.PromptProductPurchaseFinished:Connect(function(userId, id, bought)
	if not bought then return end
	local plr = game.Players:GetPlayerByUserId(userId)
	inventory:AddItem(plr, id)
end)
