-- @path ServerScriptService.Data
-- @class Script
-- @expect DS_NO_SESSION_LOCK
-- Planted: careful saving, but two servers can hold the same player's data (duplication).
local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("Inventory")
local cache = {}

Players.PlayerAdded:Connect(function(player)
	local ok, data = pcall(function()
		return store:GetAsync("inv_" .. player.UserId)
	end)
	if not ok then player:Kick("Data failed to load, please rejoin") return end
	cache[player] = data or { items = {} }
end)

local function save(player)
	local data = cache[player]
	if not data then return end
	pcall(function()
		store:UpdateAsync("inv_" .. player.UserId, function()
			return data
		end)
	end)
end

Players.PlayerRemoving:Connect(save)
game:BindToClose(function()
	for _, player in Players:GetPlayers() do save(player) end
end)
