-- @remote ClaimDaily
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE, NO_STATE_CHECK
-- @baseline 1
-- Planted bug: remotes come from a shared Remotes module; the client reports its own login streak.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Remotes = require(ReplicatedStorage.Shared.Remotes)
local lastClaim = {}

Remotes.ClaimDaily.OnServerEvent:Connect(function(player, streak)
	if typeof(streak) ~= "number" then return end
	if lastClaim[player] and os.clock() - lastClaim[player] < 1 then return end
	lastClaim[player] = os.clock()
	player.leaderstats.Coins.Value += 100 * streak
end)
