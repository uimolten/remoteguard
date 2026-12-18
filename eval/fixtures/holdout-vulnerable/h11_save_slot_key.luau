-- @remote SaveSlot
-- @kind Event
-- @expect CLIENT_DATASTORE_WRITE
-- @baseline "slot1", {}
-- Held-out v2: the client picks the DataStore key, so it can overwrite any player's save.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local DataStoreService = game:GetService("DataStoreService")
local slots = DataStoreService:GetDataStore("SaveSlots")
local last = {}

ReplicatedStorage.Remotes.SaveSlot.OnServerEvent:Connect(function(player, slotKey, build)
	if last[player] and os.clock() - last[player] < 5 then return end
	last[player] = os.clock()
	if typeof(slotKey) ~= "string" or #slotKey > 40 then return end
	if typeof(build) ~= "table" then return end
	pcall(function()
		slots:SetAsync(slotKey, { owner = player.UserId, parts = #build })
	end)
end)
