-- @path ServerScriptService.Logging
-- @class Script
-- @expect
-- Held-out v2 safe: the webhook comes from HttpService:GetSecret, on the server.
local HttpService = game:GetService("HttpService")
local webhook = HttpService:GetSecret("discord_webhook")

local function log(msg)
	pcall(HttpService.PostAsync, HttpService, webhook, HttpService:JSONEncode({ content = msg }))
end

game:GetService("Players").PlayerAdded:Connect(function(p)
	log(p.Name .. " joined")
end)
