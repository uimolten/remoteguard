-- @remote reportScore
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE, MISSING_TYPE_CHECK
-- @baseline 10
-- Planted bug: ByteNet-style packet listener (data first, player second) writes the client's score.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local packets = require(ReplicatedStorage.Shared.Packets)
local lastReport = {}

packets.reportScore.listen(function(score, player)
	if lastReport[player] and os.clock() - lastReport[player] < 1 then return end
	lastReport[player] = os.clock()
	player.leaderstats.Points.Value = score
end)
