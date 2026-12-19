-- @remote ReportPlayer
-- @kind Event
-- @expect CLIENT_TO_HTTP, NO_RATE_LIMIT
-- @baseline "SomeUser", "spamming"
-- Planted bug: every report goes straight to a Discord webhook with the client's reason text, with no limit.
local HttpService = game:GetService("HttpService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local HOOK = HttpService:GetSecret("ReportsWebhook")

Remotes.ReportPlayer.OnServerEvent:Connect(function(reporter, targetName, reason)
	if typeof(targetName) ~= "string" or typeof(reason) ~= "string" then return end
	local payload = HttpService:JSONEncode({
		content = ("%s reported %s: %s"):format(reporter.Name, targetName:sub(1, 20), reason),
	})
	HttpService:PostAsync(HOOK, payload)
end)
