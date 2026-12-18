-- @path ServerScriptService.Logger
-- @class Script
-- @expect EXPOSED_WEBHOOK
-- Planted: a webhook hardcoded in a server script (not client-readable, still a leaked secret).
local HttpService = game:GetService("HttpService")
local URL = "https://discord.com/api/webhooks/000000000000000001/REMOTEGUARD-FAKE-TOKEN-for-tests-only-0001"
game:GetService("Players").PlayerAdded:Connect(function(player)
	pcall(HttpService.PostAsync, HttpService, URL, HttpService:JSONEncode({ content = player.Name .. " joined" }))
end)
