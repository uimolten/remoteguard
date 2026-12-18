-- @remote Donate
-- @kind Event
-- @expect MISSING_PLAYER_PARAM
-- @baseline 5
-- Planted bug: an AI-written handler that forgot Roblox passes the Player first.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.Donate.OnServerEvent:Connect(function(amount)
	if last[amount] and os.clock() - last[amount] < 1 then return end
	last[amount] = os.clock()
	print("donated", amount)
end)
