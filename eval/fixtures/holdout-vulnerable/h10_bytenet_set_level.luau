-- @remote setLevel
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE
-- @baseline { level = 2 }
-- Held-out v2: ByteNet-style packet; the client tells the server its new level.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local packets = require(ReplicatedStorage.Shared.Packets)

packets.setLevel.listen(function(data, player)
	if typeof(data) ~= "table" or typeof(data.level) ~= "number" then return end
	local stats = player:FindFirstChild("leaderstats")
	if stats then
		stats.Level.Value = data.level
	end
end)
