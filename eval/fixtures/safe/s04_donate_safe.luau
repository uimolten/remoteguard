-- @remote DonateSafe
-- @kind Event
-- @baseline 1, 5
-- Safe: client-chosen amount, fully validated (type, NaN, integer, range, balance).
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local Players = game:GetService("Players")
local MAX_DONATION = 1000
local lastDonation = {}

Remotes.DonateSafe.OnServerEvent:Connect(function(player, targetUserId, amount)
	if typeof(targetUserId) ~= "number" or typeof(amount) ~= "number" then return end
	if amount ~= amount or amount % 1 ~= 0 then return end
	if amount < 1 or amount > MAX_DONATION then return end
	local now = os.clock()
	if lastDonation[player] and now - lastDonation[player] < 2 then return end
	lastDonation[player] = now

	local target = Players:GetPlayerByUserId(targetUserId)
	if not target or target == player then return end
	local fromCoins = player.leaderstats.Coins
	if fromCoins.Value < amount then return end
	fromCoins.Value -= amount
	target.leaderstats.Coins.Value += amount
end)
