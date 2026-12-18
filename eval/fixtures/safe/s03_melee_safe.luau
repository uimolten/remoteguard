-- @remote MeleeHit
-- @kind Event
-- @baseline workspace.__RemoteGuardVictim
-- Safe: target type/class check, resolved to a player, team + distance check,
-- server-side damage, per-player cooldown, attacker must be alive.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local Players = game:GetService("Players")
local DAMAGE = 15
local RANGE = 10
local lastSwing = {}

Remotes.MeleeHit.OnServerEvent:Connect(function(player, targetModel)
	local now = os.clock()
	if lastSwing[player] and now - lastSwing[player] < 0.6 then return end
	lastSwing[player] = now

	if typeof(targetModel) ~= "Instance" or not targetModel:IsA("Model") then return end
	local victim = Players:GetPlayerFromCharacter(targetModel)
	if not victim or victim == player or victim.Team == player.Team then return end

	local myChar = player.Character
	local myHum = myChar and myChar:FindFirstChildOfClass("Humanoid")
	if not myHum or myHum.Health <= 0 then return end
	local distance = (targetModel:GetPivot().Position - myChar:GetPivot().Position).Magnitude
	if distance > RANGE then return end

	local hum = targetModel:FindFirstChildOfClass("Humanoid")
	if hum then hum:TakeDamage(DAMAGE) end
end)
