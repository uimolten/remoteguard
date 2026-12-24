-- Teleport to a checkpoint. The client sends a checkpoint id, never a position.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local RemoteValidator = require(ServerScriptService.RemoteGuard.RemoteValidator)
local RateLimiter = require(ServerScriptService.RemoteGuard.RateLimiter)

local remote = ReplicatedStorage.Remotes.GoToCheckpoint -- RemoteEvent
local limiter = RateLimiter.new(1, 2)

-- TODO: your checkpoints and the stage each one needs
local CHECKPOINTS = {
	Start = { position = CFrame.new(0, 5, 0), stage = 0 },
	Cave = { position = CFrame.new(200, 5, 0), stage = 3 },
}

remote.OnServerEvent:Connect(function(player: Player, checkpointId: any)
	if not limiter:allow(player) then return end
	if not RemoteValidator.oneOf(checkpointId, CHECKPOINTS) then return end
	local checkpoint = CHECKPOINTS[checkpointId]
	-- the server's own record of how far this player got
	if (player:GetAttribute("Stage") or 0) < checkpoint.stage then return end

	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if not humanoid or humanoid.Health <= 0 then return end
	-- if you run MovementGuard, call MovementGuard.allowTeleport(player) first
	character:PivotTo(checkpoint.position)
end)
