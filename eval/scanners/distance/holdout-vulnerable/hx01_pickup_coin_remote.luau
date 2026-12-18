-- @path ServerScriptService.Coins
-- @class Script
-- @expect MISSING_DISTANCE_CHECK
-- Held-out v2: the client reports which coin it touched; nothing checks the player is near it.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local CoinFolder = workspace:WaitForChild("Coins")
local last = {}

ReplicatedStorage.Remotes.CollectCoin.OnServerEvent:Connect(function(player, coin)
	if last[player] and os.clock() - last[player] < 0.1 then return end
	last[player] = os.clock()
	if typeof(coin) ~= "Instance" or not coin:IsDescendantOf(CoinFolder) then return end
	coin:Destroy()
	player.leaderstats.Coins.Value += 1
end)
