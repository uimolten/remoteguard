-- @path ServerScriptService.Data
-- @class Script
-- Safe: UpdateAsync with a session lock field, pcall everywhere, BindToClose.
local Players = game:GetService("Players")
local DataStoreService = game:GetService("DataStoreService")
local store = DataStoreService:GetDataStore("PlayerData")
local JOB = game.JobId
local cache = {}

local function load(player)
	local ok, data = pcall(function()
		return store:UpdateAsync("player_" .. player.UserId, function(old)
			old = old or { coins = 0 }
			if old.lockedBy and old.lockedBy ~= JOB and os.time() - (old.lockedAt or 0) < 1800 then
				return nil
			end
			old.lockedBy, old.lockedAt = JOB, os.time()
			return old
		end)
	end)
	if not ok or not data or data.lockedBy ~= JOB then player:Kick("Your data is open in another server, rejoin in a minute") return end
	cache[player] = data
end

local function save(player, release)
	local data = cache[player]
	if not data then return end
	pcall(function()
		store:UpdateAsync("player_" .. player.UserId, function(old)
			if old and old.lockedBy ~= JOB then return nil end
			data.lockedBy = if release then nil else JOB
			return data
		end)
	end)
end

Players.PlayerAdded:Connect(load)
Players.PlayerRemoving:Connect(function(player) save(player, true) cache[player] = nil end)
game:BindToClose(function()
	for _, player in Players:GetPlayers() do save(player, true) end
end)
