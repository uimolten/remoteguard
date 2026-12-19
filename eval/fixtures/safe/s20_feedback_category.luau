-- @remote SendFeedback
-- @kind Event
-- @expect
-- @baseline "bug"
-- Safe: the client picks a category; the server builds the webhook message and limits it.
local HttpService = game:GetService("HttpService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local WEBHOOK = require(game:GetService("ServerStorage").Secrets).FeedbackWebhook
local CATEGORIES = { bug = "Bug report", idea = "Idea", praise = "Praise" }
local sent = {}

Remotes.SendFeedback.OnServerEvent:Connect(function(player, category)
	if sent[player.UserId] then return end
	local label = CATEGORIES[category]
	if not label then return end
	sent[player.UserId] = true
	pcall(function()
		HttpService:PostAsync(WEBHOOK, HttpService:JSONEncode({ content = label .. " from " .. player.UserId }))
	end)
end)
