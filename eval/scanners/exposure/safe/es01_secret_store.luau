-- @path ServerScriptService.Logger
-- @class Script
-- Safe: reads the webhook from Roblox Secrets on the server.
local HttpService = game:GetService("HttpService")
local webhookUrl = HttpService:GetSecret("report_webhook")
game:GetService("Players").PlayerAdded:Connect(function(player)
	pcall(HttpService.PostAsync, HttpService, webhookUrl, HttpService:JSONEncode({ content = player.Name .. " joined" }))
end)
