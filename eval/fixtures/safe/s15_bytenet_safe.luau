-- @remote reportScoreSafe
-- @kind Event
-- @baseline 10
-- Safe: ByteNet-style listener only accepts a small, validated increment that the server caps.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local packets = require(ReplicatedStorage.Shared.Packets)
local lastReport = {}

packets.reportScoreSafe.listen(function(points, player)
	if typeof(points) ~= "number" or points ~= points or points % 1 ~= 0 then return end
	if points < 1 or points > 10 then return end
	if lastReport[player] and os.clock() - lastReport[player] < 1 then return end
	lastReport[player] = os.clock()
	if not player:GetAttribute("InRound") then return end
	player.leaderstats.Points.Value += points
end)
