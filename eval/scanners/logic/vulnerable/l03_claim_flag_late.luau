-- @path ServerScriptService.Codes
-- @expect CHECK_THEN_WAIT
local Remotes = game:GetService("ReplicatedStorage").Remotes
local store = game:GetService("DataStoreService"):GetDataStore("Codes")
local claimed = {}

Remotes.ClaimDaily.OnServerEvent:Connect(function(player)
	if claimed[player.UserId] then return end
	local ok, last = pcall(function()
		return store:GetAsync("daily_" .. player.UserId)
	end)
	if not ok or (last and os.time() - last < 86400) then return end
	player.leaderstats.Gems.Value += 50
	claimed[player.UserId] = true
end)
