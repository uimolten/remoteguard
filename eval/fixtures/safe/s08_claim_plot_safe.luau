-- @remote ClaimPlotSafe
-- @kind Event
-- @baseline workspace.__RemoteGuardVictim.OwnedPart
-- Safe: plot must be one of the map's plots, unowned, and the player can only own one.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local plotsFolder = workspace:WaitForChild("Plots")
local ownerOf: { [Player]: Instance } = {}
local lastClaim = {}

Remotes.ClaimPlotSafe.OnServerEvent:Connect(function(player, plot)
	if lastClaim[player] and os.clock() - lastClaim[player] < 1 then return end
	lastClaim[player] = os.clock()
	if typeof(plot) ~= "Instance" or plot.Parent ~= plotsFolder then return end
	if plot:GetAttribute("OwnerUserId") ~= nil then return end
	if ownerOf[player] then return end
	ownerOf[player] = plot
	plot:SetAttribute("OwnerUserId", player.UserId)
end)
