-- @path ServerScriptService.Data
-- @expect DS_LOAD_FAIL_SAVES_DEFAULTS
local store = game:GetService("DataStoreService"):GetDataStore("PlayerData")
local cache = {}
local function default() return { Coins = 0, Level = 1 } end

game:GetService("Players").PlayerAdded:Connect(function(player)
	local ok, saved = pcall(function()
		return store:GetAsync("p_" .. player.UserId)
	end)
	if not ok then
		warn("load failed", saved)
		cache[player] = { Coins = 0, Level = 1 }
		return
	end
	cache[player] = saved or default()
end)

local function save(player)
	local data = cache[player]
	pcall(function()
		store:UpdateAsync("p_" .. player.UserId, function(old)
			if old and old.Version and old.Version > data.Version then return nil end
			return data
		end)
	end)
end
game:GetService("Players").PlayerRemoving:Connect(save)
game:BindToClose(function()
	for _, p in game:GetService("Players"):GetPlayers() do save(p) end
end)
