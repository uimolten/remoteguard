-- @remote ClickReward
-- @kind Event
-- @expect NO_RATE_LIMIT
-- @baseline
-- Planted bug: no arguments, but nothing stops an auto-clicker firing 1000x/sec.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")

Remotes.ClickReward.OnServerEvent:Connect(function(player)
	local stats = player:FindFirstChild("leaderstats")
	if stats then
		stats.Coins.Value += 1
	end
end)
