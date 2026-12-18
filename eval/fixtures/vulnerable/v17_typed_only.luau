--!strict
-- @remote BuyGems
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE, MISSING_TYPE_CHECK
-- @baseline 1
-- Planted bug: Luau type annotations look like validation but are erased at runtime.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last: { [Player]: number } = {}

Remotes.BuyGems.OnServerEvent:Connect(function(player: Player, gems: number)
	if last[player] and os.clock() - last[player] < 1 then return end
	last[player] = os.clock()
	local stats = player:FindFirstChild("leaderstats") :: Folder
	local coins = stats:FindFirstChild("Coins") :: IntValue
	local gemStat = stats:FindFirstChild("Gems") :: IntValue
	if coins.Value < gems * 10 then return end
	coins.Value -= gems * 10
	gemStat.Value += gems
end)
