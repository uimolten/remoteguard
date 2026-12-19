-- @remote MountAt
-- @kind Function
-- @expect CLIENT_SETS_POSITION
-- @baseline CFrame.new(0, 5, 0)
-- Planted bug: a RemoteFunction snaps the root part to a client CFrame "to line up with the mount".
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local busy = {}

Remotes.MountAt.OnServerInvoke = function(player, seatCFrame)
	if busy[player] then return false end
	busy[player] = true
	if typeof(seatCFrame) ~= "CFrame" then busy[player] = nil return false end
	local humanoid = player.Character and player.Character:FindFirstChildOfClass("Humanoid")
	if humanoid and humanoid.RootPart then
		humanoid.RootPart.CFrame = seatCFrame
	end
	task.delay(1, function() busy[player] = nil end)
	return true
end
