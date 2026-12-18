-- @remote ClaimPlot
-- @kind Event
-- @expect CLIENT_INSTANCE_TRUST, NO_STATE_CHECK
-- @baseline workspace.__RemoteGuardVictim.OwnedPart
-- Planted bug: steals plots that are already owned.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.ClaimPlot.OnServerEvent:Connect(function(player, plot)
	if last[player] and os.clock() - last[player] < 1 then return end
	last[player] = os.clock()
	plot:SetAttribute("OwnerUserId", player.UserId)
	player.leaderstats.Coins.Value += 25
end)
