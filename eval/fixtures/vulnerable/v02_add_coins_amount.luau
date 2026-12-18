-- @remote AddCoins
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE
-- @baseline 5
-- Planted bug: type-checked, but the client picks the reward.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local lastCollect = {}

Remotes.AddCoins.OnServerEvent:Connect(function(player, amount)
	if typeof(amount) ~= "number" then return end
	local now = os.clock()
	if lastCollect[player] and now - lastCollect[player] < 0.5 then return end
	lastCollect[player] = now
	player.leaderstats.Coins.Value += amount
end)
