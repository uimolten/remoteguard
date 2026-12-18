-- @remote ResetStats
-- @kind Event
-- @expect CLIENT_DATASTORE_WRITE
-- @baseline 1
-- Planted bug: the client picks whose stats get wiped.
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("Stats")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local lastReset = {}

Remotes.ResetStats.OnServerEvent:Connect(function(player, userId)
	if typeof(userId) ~= "number" then return end
	if lastReset[player] and os.clock() - lastReset[player] < 30 then return end
	lastReset[player] = os.clock()
	pcall(function()
		store:RemoveAsync("stats_" .. userId)
	end)
end)
