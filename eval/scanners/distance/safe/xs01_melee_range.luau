-- @path ServerScriptService.Combat
-- @class Script
-- Safe: melee with a server-side range check.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local RANGE = 8
local lastSwing = {}
Remotes.SwingSafe.OnServerEvent:Connect(function(player, target)
	if typeof(target) ~= "Instance" or not target:IsA("Model") then return end
	if lastSwing[player] and os.clock() - lastSwing[player] < 0.4 then return end
	lastSwing[player] = os.clock()
	local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
	local humanoid = target:FindFirstChildOfClass("Humanoid")
	if not root or not humanoid or target == player.Character then return end
	if (target:GetPivot().Position - root.Position).Magnitude > RANGE then return end
	humanoid:TakeDamage(15)
end)
