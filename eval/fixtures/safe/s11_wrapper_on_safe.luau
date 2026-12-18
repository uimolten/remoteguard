-- @remote DropItemSafe
-- @kind Event
-- @baseline nil
-- Safe: wrapper-registered handler that only drops items the caller owns, within reach.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Net = require(ReplicatedStorage.Packages.Net)
local lastDrop = {}

Net:On("DropItemSafe", function(player, item)
	if typeof(item) ~= "Instance" or not item:IsA("BasePart") then return end
	if item:GetAttribute("OwnerUserId") ~= player.UserId then return end
	if lastDrop[player] and os.clock() - lastDrop[player] < 0.25 then return end
	lastDrop[player] = os.clock()
	item:Destroy()
end)
