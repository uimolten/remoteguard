-- @path ServerScriptService.PlayerData
-- @class Script
-- @expect DS_NO_BINDTOCLOSE
-- Held-out v2: careful UpdateAsync saves in pcall, but nothing saves when the server shuts down.
local Players = game:GetService("Players")
local store = game:GetService("DataStoreService"):GetDataStore("Stats_v2")
local session = {}

Players.PlayerAdded:Connect(function(player)
	local ok, data = pcall(store.GetAsync, store, "u" .. player.UserId)
	session[player] = (ok and data) or { wins = 0 }
end)

Players.PlayerRemoving:Connect(function(player)
	local data = session[player]
	session[player] = nil
	if not data then return end
	pcall(function()
		store:UpdateAsync("u" .. player.UserId, function()
			return data
		end)
	end)
end)
