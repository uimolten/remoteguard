-- @remote Action
-- @kind Event
-- @expect 
-- @baseline "equip"
local Remotes = game:GetService("ReplicatedStorage").Remotes
local last = {}
local ACTIONS = {
	equip = function(player) player:SetAttribute("Equipped", true) end,
	unequip = function(player) player:SetAttribute("Equipped", false) end,
}
Remotes.Action.OnServerEvent:Connect(function(player, name)
	if typeof(name) ~= "string" then return end
	local now = os.clock()
	if now - (last[player] or 0) < 0.2 then return end
	last[player] = now
	local action = ACTIONS[name]
	if action then action(player) end
end)
