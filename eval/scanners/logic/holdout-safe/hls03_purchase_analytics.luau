-- @path ServerScriptService.Analytics
local mps = game:GetService("MarketplaceService")
local analytics = game:GetService("AnalyticsService")
mps.PromptProductPurchaseFinished:Connect(function(userId, id, bought)
	local plr = game.Players:GetPlayerByUserId(userId)
	if plr and not bought then
		analytics:LogCustomEvent(plr, "PurchaseCancelled")
	end
end)
