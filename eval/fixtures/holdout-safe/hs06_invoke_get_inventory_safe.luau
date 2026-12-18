-- @remote GetInventory
-- @kind Function
-- @expect
-- @baseline
-- Held-out v2 safe: read-only RemoteFunction that returns the caller's own inventory.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local GetInventory = ReplicatedStorage.Remotes.GetInventory

GetInventory.OnServerInvoke = function(player)
	local list = {}
	local inv = player:FindFirstChild("Inventory")
	if not inv then return list end
	for _, item in inv:GetChildren() do
		table.insert(list, { name = item.Name, count = item:GetAttribute("Count") or 1 })
	end
	return list
end
