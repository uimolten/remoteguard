-- @remote ReplicateAim
-- @kind Event
-- @expect MISSING_TYPE_CHECK, MISSING_NUMERIC_VALIDATION
-- @baseline Vector3.new(0, 0, -1)
-- Planted bug: an UnreliableRemoteEvent fired every frame turns the character toward any vector, NaN included.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local AimEvent = ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("ReplicateAim") :: UnreliableRemoteEvent
local lastAim = {}

AimEvent.OnServerEvent:Connect(function(player, direction)
	local now = os.clock()
	if lastAim[player] and now - lastAim[player] < 1 / 30 then return end
	lastAim[player] = now
	local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
	if not root then return end
	root.CFrame = CFrame.lookAt(root.Position, root.Position + direction)
end)
