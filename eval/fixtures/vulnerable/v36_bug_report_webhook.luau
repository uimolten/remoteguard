-- @remote ReportBug
-- @kind Event
-- @expect CLIENT_TO_HTTP
-- @baseline "the door is stuck"
-- Planted bug: forwards whatever the client types to a Discord webhook, as often as it likes.
local HttpService = game:GetService("HttpService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local WEBHOOK = require(game:GetService("ServerStorage").Secrets).BugWebhook

Remotes.ReportBug.OnServerEvent:Connect(function(player, message)
	if typeof(message) ~= "string" then return end
	pcall(function()
		HttpService:PostAsync(WEBHOOK, HttpService:JSONEncode({ content = player.Name .. ": " .. message }))
	end)
end)
