-- @remote ReportBug
-- @kind Event
-- @baseline "the door is stuck"
-- Safe: capped length and at most one report per player every 30 seconds.
local HttpService = game:GetService("HttpService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local WEBHOOK = require(game:GetService("ServerStorage").Secrets).BugWebhook
local lastReport = {}

Remotes.ReportBug.OnServerEvent:Connect(function(player, message)
	if lastReport[player.UserId] and os.time() - lastReport[player.UserId] < 30 then return end
	if typeof(message) ~= "string" or #message == 0 or #message > 300 then return end
	lastReport[player.UserId] = os.time()
	pcall(function()
		HttpService:PostAsync(WEBHOOK, HttpService:JSONEncode({ content = player.Name .. ": " .. message }))
	end)
end)
