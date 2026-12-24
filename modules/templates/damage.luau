-- Melee attack. The client says who it aimed at: the server decides the damage and checks reach, cooldown and life.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local RemoteValidator = require(ServerScriptService.RemoteGuard.RemoteValidator)
local RateLimiter = require(ServerScriptService.RemoteGuard.RateLimiter)

local remote = ReplicatedStorage.Remotes.Attack -- RemoteEvent
local limiter = RateLimiter.new(5, 5)
local DAMAGE = 20
local REACH = 12 -- studs; a little more than the weapon, to allow for lag
local COOLDOWN = 0.5

local lastSwing: { [Player]: number } = {}

remote.OnServerEvent:Connect(function(player: Player, target: any)
	if not limiter:allow(player) then return end
	-- a living character (not the attacker's own) within reach
	if not RemoteValidator.canTarget(target, player, REACH) then return end

	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if not humanoid or humanoid.Health <= 0 then return end

	local now = os.clock()
	if now - (lastSwing[player] or 0) < COOLDOWN then return end
	lastSwing[player] = now

	-- TODO: check teams, safe zones and that the weapon is equipped
	target:FindFirstChildOfClass("Humanoid"):TakeDamage(DAMAGE)
end)

game:GetService("Players").PlayerRemoving:Connect(function(player)
	lastSwing[player] = nil
end)
