-- @path StarterGui.Shop.VipButton.Prompt
-- @class LocalScript
-- Safe: if the player lacks the pass, prompt the purchase; nothing is unlocked on the client.
local MarketplaceService = game:GetService("MarketplaceService")
local player = game:GetService("Players").LocalPlayer
local PASS_ID = 24681357

script.Parent.MouseButton1Click:Connect(function()
	local ok, owns = pcall(MarketplaceService.UserOwnsGamePassAsync, MarketplaceService, player.UserId, PASS_ID)
	if ok and not owns then
		MarketplaceService:PromptGamePassPurchase(player, PASS_ID)
	end
end)
