-- @path ReplicatedStorage.Modules.DataManager
-- @class ModuleScript
-- @expect SERVER_LOGIC_CLIENT_VISIBLE
-- Planted: server-only data code placed where every client can read it.
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("PlayerData_v3")
local DataManager = {}
function DataManager.load(player)
	return store:GetAsync("u_" .. player.UserId)
end
return DataManager
