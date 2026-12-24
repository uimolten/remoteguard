-- @path ServerScriptService.Merch
-- @expect PURCHASE_SIGNAL_TRUSTED
local MarketplaceService = game:GetService("MarketplaceService")
local Rewards = require(game:GetService("ServerScriptService").Rewards)

local function onFinished(player, assetId, purchased)
	if not purchased then return end
	Rewards.giveShirtBonus(player, assetId)
end

MarketplaceService.PromptPurchaseFinished:Connect(onFinished)
