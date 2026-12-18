-- @remote Upgrade
-- @kind Event
-- @expect MISSING_AFFORDABILITY_CHECK, NO_RATE_LIMIT
-- @baseline
-- Planted bug: never checks the balance before charging.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local UPGRADE_COST = 100

Remotes.Upgrade.OnServerEvent:Connect(function(player)
	local stats = player.leaderstats
	stats.Coins.Value -= UPGRADE_COST
	stats.Level.Value += 1
end)
