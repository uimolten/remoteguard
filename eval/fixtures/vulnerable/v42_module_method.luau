-- @remote Action
-- @kind Event
-- @expect CLIENT_CHOSEN_MEMBER
-- @baseline "Equip"
local Remotes = game:GetService("ReplicatedStorage").Remotes
local InventoryService = require(game:GetService("ServerScriptService").InventoryService)
Remotes.Action.OnServerEvent:Connect(function(player, method, item)
	if typeof(method) ~= "string" or typeof(item) ~= "string" then return end
	InventoryService[method](player, item)
end)
