-- @remote ReplicateAimSafe
-- @kind Event
-- @baseline Vector3.new(0, 0, -1)
-- Safe: UnreliableRemoteEvent with type, NaN and unit-length checks and a per-player rate limit.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local AimEvent = ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("ReplicateAimSafe") :: UnreliableRemoteEvent
local lastAim = {}

AimEvent.OnServerEvent:Connect(function(player, direction)
	if typeof(direction) ~= "Vector3" or direction ~= direction then return end
	if math.abs(direction.Magnitude - 1) > 0.01 then return end
	local now = os.clock()
	if lastAim[player] and now - lastAim[player] < 1 / 30 then return end
	lastAim[player] = now
	local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
	if not root then return end
	root.CFrame = CFrame.lookAt(root.Position, root.Position + Vector3.new(direction.X, 0, direction.Z))
end)
