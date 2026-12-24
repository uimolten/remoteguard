-- @remote GiveCash
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE
-- @baseline 100
local Net = require(game:GetService("ReplicatedStorage").Net)
Net.event("GiveCash").OnServerEvent:Connect(function(player, amount)
	player.leaderstats.Cash.Value += amount
end)
