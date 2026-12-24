-- @remote Menu
-- @kind Event
-- @baseline "Hatch", 1
-- Only the player's own plot number gets through, and the coin setter is behind an admin check.
local ADMIN_USER_IDS = { [1] = true }
local plotOf, last = {}, {}
game.ReplicatedStorage.Menu.OnServerEvent:Connect(function(player, action, value)
	if type(action) ~= "string" then return end
	if os.clock() - (last[player] or 0) < 0.5 then return end
	last[player] = os.clock()
	if action == "Hatch" then
		if plotOf[player.UserId] ~= value then return end
		local plot = workspace.Plots:FindFirstChild("Plot_" .. value)
		if plot then plot.Egg.Transparency = 0 end
	elseif action == "SetCoins" then
		if not ADMIN_USER_IDS[player.UserId] then
			return
		end
		player.leaderstats.Coins.Value = value
	end
end)
