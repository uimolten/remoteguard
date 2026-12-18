-- @remote GetProfile
-- @kind Function
-- @baseline
-- Safe: RemoteFunction with no client input, returns only the caller's own data.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local lastCall = {}

Remotes.GetProfile.OnServerInvoke = function(player)
	local now = os.clock()
	if lastCall[player] and now - lastCall[player] < 1 then return nil end
	lastCall[player] = now
	local stats = player:FindFirstChild("leaderstats")
	return {
		coins = stats and stats.Coins.Value or 0,
		level = stats and stats.Level.Value or 1,
	}
end
