-- @remote DropItem
-- @kind Event
-- @expect CLIENT_INSTANCE_TRUST
-- @baseline nil
-- Planted bug: a networking wrapper with string names; destroys whatever part the client names.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Net = require(ReplicatedStorage.Packages.Net)
local lastDrop = {}

Net:On("DropItem", function(player, item)
	if typeof(item) ~= "Instance" or not item:IsA("BasePart") then return end
	if lastDrop[player] and os.clock() - lastDrop[player] < 0.25 then return end
	lastDrop[player] = os.clock()
	item:Destroy()
end)
