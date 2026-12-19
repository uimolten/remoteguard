-- @path StarterGui.HUD.VipBadge
-- @class LocalScript
-- Safe: the gamepass check only shows a badge; nothing is unlocked on the client.
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local player = Players.LocalPlayer

local ok, owns = pcall(MarketplaceService.UserOwnsGamePassAsync, MarketplaceService, player.UserId, 123456789)
script.Parent.VipBadge.Visible = ok and owns
