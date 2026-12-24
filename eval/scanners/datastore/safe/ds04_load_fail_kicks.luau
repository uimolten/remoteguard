-- @path ServerScriptService.Data
local store = game:GetService("DataStoreService"):GetDataStore("PlayerData")
local cache = {}
game:GetService("Players").PlayerAdded:Connect(function(player)
	local ok, data
	for attempt = 1, 3 do
		ok, data = pcall(function()
			return store:GetAsync("player_" .. player.UserId)
		end)
		if ok then break end
		task.wait(2 ^ attempt)
	end
	if not ok then
		player:Kick("Your data could not be loaded. Please rejoin.")
		return
	end
	cache[player] = data or { Coins = 0, SessionLock = game.JobId }
end)
local function save(player)
	local data = cache[player]
	if not data then return end
	pcall(function()
		store:UpdateAsync("player_" .. player.UserId, function(old)
			if old and old.SessionLock and old.SessionLock ~= game.JobId then return nil end
			return data
		end)
	end)
end
game:GetService("Players").PlayerRemoving:Connect(save)
game:BindToClose(function()
	for _, p in game:GetService("Players"):GetPlayers() do save(p) end
end)
