-- @path ServerScriptService.Combat
-- @class Script
-- @expect
-- Held-out v2 safe: punch remote that checks the target is a character within 8 studs.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Players = game:GetService("Players")
local cd = {}

ReplicatedStorage.Remotes.Punch.OnServerEvent:Connect(function(player, targetCharacter)
	if cd[player] and os.clock() - cd[player] < 0.5 then return end
	cd[player] = os.clock()
	if typeof(targetCharacter) ~= "Instance" or not targetCharacter:IsA("Model") then return end
	if not Players:GetPlayerFromCharacter(targetCharacter) or targetCharacter == player.Character then return end
	local myRoot = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
	local theirRoot = targetCharacter:FindFirstChild("HumanoidRootPart")
	local hum = targetCharacter:FindFirstChildOfClass("Humanoid")
	if not (myRoot and theirRoot and hum) then return end
	if (myRoot.Position - theirRoot.Position).Magnitude > 8 then return end
	hum:TakeDamage(10)
end)
