-- @path StarterGui.Shop.VipButton.LocalScript
-- @class LocalScript
-- @expect CLIENT_SIDE_GATE
-- Planted: the gamepass is checked on the client, then a remote hands out the VIP sword.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local GiveVipSword = ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("GiveVipSword")
local player = Players.LocalPlayer

script.Parent.MouseButton1Click:Connect(function()
	if not MarketplaceService:UserOwnsGamePassAsync(player.UserId, 987654321) then
		MarketplaceService:PromptGamePassPurchase(player, 987654321)
		return
	end
	GiveVipSword:FireServer()
end)
