-- @remote GetReward
-- @kind Function
-- @expect TRUSTED_CLIENT_VALUE, MISSING_TYPE_CHECK
-- @baseline 1
-- Planted bug: RemoteFunction lets the client pick the multiplier.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local claimed = {}

Remotes.GetReward.OnServerInvoke = function(player, multiplier)
	if claimed[player] and os.clock() - claimed[player] < 2 then
		return false
	end
	claimed[player] = os.clock()
	player.leaderstats.Coins.Value += 10 * multiplier
	return true
end
