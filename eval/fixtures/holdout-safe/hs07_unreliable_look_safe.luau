-- @remote LookDirection
-- @kind Event
-- @expect
-- @baseline Vector3.new(0, 0, -1)
-- Held-out v2 safe: UnreliableRemoteEvent for head-look replication, validated and throttled.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local LookDirection = ReplicatedStorage.Remotes.LookDirection
local lastLook = {}

LookDirection.OnServerEvent:Connect(function(player, dir)
	local now = os.clock()
	if lastLook[player] and now - lastLook[player] < 0.05 then return end
	lastLook[player] = now
	if typeof(dir) ~= "Vector3" then return end
	if dir ~= dir or dir.Magnitude < 0.5 or dir.Magnitude > 1.5 then return end
	local character = player.Character
	if character then
		character:SetAttribute("LookDirection", dir.Unit)
	end
end)
