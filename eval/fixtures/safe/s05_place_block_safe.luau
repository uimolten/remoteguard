-- @remote PlaceBlock
-- @kind Event
-- @baseline Vector3.new(0, 5, 0)
-- Safe: Vector3 type, NaN check, distance from character, grid snap, block cap, cooldown.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local MAX_BLOCKS = 200
local REACH = 24
local placed: { [Player]: number } = {}
local lastPlace: { [Player]: number } = {}

Remotes.PlaceBlock.OnServerEvent:Connect(function(player, position)
	if typeof(position) ~= "Vector3" then return end
	if position ~= position or position.Magnitude == math.huge then return end
	local now = os.clock()
	if lastPlace[player] and now - lastPlace[player] < 0.15 then return end
	lastPlace[player] = now

	local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
	if not root then return end
	if (root.Position - position).Magnitude > REACH then return end
	if (placed[player] or 0) >= MAX_BLOCKS then return end
	placed[player] = (placed[player] or 0) + 1

	local block = Instance.new("Part")
	block.Size = Vector3.new(4, 4, 4)
	block.Anchored = true
	block.Position = Vector3.new(math.round(position.X / 4) * 4, math.round(position.Y / 4) * 4, math.round(position.Z / 4) * 4)
	block:SetAttribute("OwnerUserId", player.UserId)
	block.Parent = workspace
end)
