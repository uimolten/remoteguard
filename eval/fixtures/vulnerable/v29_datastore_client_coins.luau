-- @remote SaveCoins
-- @kind Event
-- @expect CLIENT_DATASTORE_WRITE
-- @baseline 10
-- Planted bug: the client "syncs" its coin count, and the server saves it.
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("Coins")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local lastSave = {}

Remotes.SaveCoins.OnServerEvent:Connect(function(player, coins)
	if lastSave[player] and os.clock() - lastSave[player] < 6 then return end
	lastSave[player] = os.clock()
	pcall(function()
		store:SetAsync("coins_" .. player.UserId, coins)
	end)
end)
