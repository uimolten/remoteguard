-- @remote UpdateSign
-- @kind Event
-- @expect TEXT_NOT_FILTERED
-- @baseline "Welcome to my shop"
-- Planted bug: the sign text is sent to every client as typed.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Remotes = ReplicatedStorage.Remotes
local cooldown = {}

Remotes.UpdateSign.OnServerEvent:Connect(function(player, text)
	if cooldown[player] and os.clock() - cooldown[player] < 5 then return end
	cooldown[player] = os.clock()
	if typeof(text) ~= "string" or #text > 120 then return end
	Remotes.SignChanged:FireAllClients(player.UserId, text)
end)
