-- @path ServerScriptService.Data
-- @expect DS_LOAD_FAIL_SAVES_DEFAULTS, DS_UPDATE_IGNORES_OLD
local store = game:GetService("DataStoreService"):GetDataStore("PlayerData")
local DEFAULT = { Coins = 0 }
local cache = {}
local function load(player)
	local ok, data = pcall(store.GetAsync, store, "player_" .. player.UserId)
	cache[player.UserId] = data or table.clone(DEFAULT)
end
local function save(player)
	local ok, err = pcall(function()
		store:UpdateAsync("player_" .. player.UserId, function()
			return cache[player.UserId]
		end)
	end)
	if not ok then warn(err) end
end
game:GetService("Players").PlayerAdded:Connect(load)
game:GetService("Players").PlayerRemoving:Connect(save)
game:BindToClose(function()
	for _, p in game:GetService("Players"):GetPlayers() do save(p) end
end)
