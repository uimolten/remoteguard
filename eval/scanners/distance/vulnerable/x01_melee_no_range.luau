-- @path ServerScriptService.Combat
-- @class Script
-- @expect MISSING_DISTANCE_CHECK
-- Planted: typed and rate-limited, but the target can be anywhere on the map (kill aura).
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local lastSwing = {}
Remotes.Swing.OnServerEvent:Connect(function(player, target)
	if typeof(target) ~= "Instance" or not target:IsA("Model") then return end
	if lastSwing[player] and os.clock() - lastSwing[player] < 0.4 then return end
	lastSwing[player] = os.clock()
	local humanoid = target:FindFirstChildOfClass("Humanoid")
	if humanoid and target ~= player.Character then
		humanoid:TakeDamage(15)
	end
end)
