-- Equip something the player owns. The client sends an id: the server checks ownership and uses its own copy.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local RemoteValidator = require(ServerScriptService.RemoteGuard.RemoteValidator)
local RateLimiter = require(ServerScriptService.RemoteGuard.RateLimiter)

local ServerStorage = game:GetService("ServerStorage")

local remote = ReplicatedStorage.Remotes.EquipTool -- RemoteEvent
local limiter = RateLimiter.new(4, 8)

-- TODO: every tool players can equip. The tools live in ServerStorage.Tools.
local TOOLS = {
	Sword = true,
	Shield = true,
}

remote.OnServerEvent:Connect(function(player: Player, toolId: any)
	if not limiter:allow(player) then return end
	if not RemoteValidator.oneOf(toolId, TOOLS) then return end
	-- TODO: read ownership from your player data (server side only)
	if not player:GetAttribute("Owns" .. toolId) then return end

	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	local backpack = player:FindFirstChildOfClass("Backpack")
	if not humanoid or humanoid.Health <= 0 or not backpack then return end
	if backpack:FindFirstChild(toolId) or character:FindFirstChild(toolId) then return end

	local template = ServerStorage.Tools:FindFirstChild(toolId)
	if template then
		template:Clone().Parent = backpack
	end
end)
