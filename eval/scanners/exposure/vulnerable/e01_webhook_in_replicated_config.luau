-- @path ReplicatedStorage.Shared.Config
-- @class ModuleScript
-- @expect EXPOSED_WEBHOOK
-- Planted: a Discord webhook in a client-visible config module. (Fake URL for testing.)
return {
	MaxPlayers = 12,
	ReportWebhook = "https://discord.com/api/webhooks/000000000000000000/REMOTEGUARD-FAKE-TOKEN-for-tests-only-0000",
}
