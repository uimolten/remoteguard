-- @remote SyncGold
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE, MISSING_TYPE_CHECK
-- @baseline 5
-- Planted bug: ProfileStore-style session data takes the client's gold value.
local ServerScriptService = game:GetService("ServerScriptService")
local PlayerData = require(ServerScriptService.PlayerData)
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local lastSync = {}

Remotes.SyncGold.OnServerEvent:Connect(function(player, gold)
	if lastSync[player] and os.clock() - lastSync[player] < 2 then return end
	lastSync[player] = os.clock()
	local profile = PlayerData.Profiles[player]
	if not profile then return end
	profile.Data.Gold = gold
end)
