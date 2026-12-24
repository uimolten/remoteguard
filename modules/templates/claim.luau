-- Claim a timed reward (daily, chest, playtime). The client sends nothing: the server knows the time and the reward.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local RemoteValidator = require(ServerScriptService.RemoteGuard.RemoteValidator)
local RateLimiter = require(ServerScriptService.RemoteGuard.RateLimiter)

local remote = ReplicatedStorage.Remotes.ClaimReward -- RemoteEvent
local limiter = RateLimiter.new(1, 2)
local REWARD = 50
local WAIT_SECONDS = 24 * 60 * 60

remote.OnServerEvent:Connect(function(player: Player)
	if not limiter:allow(player) then return end
	-- TODO: load LastClaim from the player's saved data when they join, and save it with the rest
	if not player:GetAttribute("DataLoaded") then return end
	local now = os.time()
	local last = player:GetAttribute("LastClaim") or 0
	if now - last < WAIT_SECONDS then return end

	local leaderstats = player:FindFirstChild("leaderstats")
	local coins = leaderstats and leaderstats:FindFirstChild("Coins")
	if not coins then return end

	-- mark it claimed before paying, with nothing that waits in between
	player:SetAttribute("LastClaim", now)
	coins.Value += REWARD
end)
