-- @remote OpenChest
-- @kind Event
-- @baseline workspace.__RemoteGuardVictim.OwnedPart
-- Held-out safe: named handler, chest must be tagged, unopened, and in reach.
local CollectionService = game:GetService("CollectionService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local REWARD = 20
local lastOpen = {}

local function onOpenChest(player, chest)
	if lastOpen[player] and os.clock() - lastOpen[player] < 1 then return end
	lastOpen[player] = os.clock()
	if typeof(chest) ~= "Instance" or not CollectionService:HasTag(chest, "Chest") then return end
	if chest:GetAttribute("Opened") then return end
	local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
	if not root or (root.Position - chest:GetPivot().Position).Magnitude > 12 then return end
	chest:SetAttribute("Opened", true)
	player.leaderstats.Coins.Value += REWARD
end

Remotes.OpenChest.OnServerEvent:Connect(onOpenChest)
