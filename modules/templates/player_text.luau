-- Player text others can see (pet name, sign, team name). Checked, filtered on the server, and only then shown.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local RemoteValidator = require(ServerScriptService.RemoteGuard.RemoteValidator)
local RateLimiter = require(ServerScriptService.RemoteGuard.RateLimiter)

local SafeText = require(ServerScriptService.RemoteGuard.SafeText)

local remote = ReplicatedStorage.Remotes.SetPetName -- RemoteEvent
local limiter = RateLimiter.new(0.2, 2) -- filtering is a web request: keep this low
local MAX_LENGTH = 20

remote.OnServerEvent:Connect(function(player: Player, petName: any)
	if not limiter:allow(player) then return end
	if not RemoteValidator.string(petName, MAX_LENGTH) or petName == "" then return end

	-- nil when Roblox could not filter it: never show the raw text instead
	local filtered = SafeText.forBroadcast(petName, player, MAX_LENGTH)
	if not filtered then return end

	-- TODO: show it where your game needs it. Save the original text and filter again when you show it later.
	player:SetAttribute("PetName", filtered)
end)
