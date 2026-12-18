-- @path ServerScriptService.Leaderboard
-- @class Script
-- Safe: reads an OrderedDataStore for a leaderboard, inside pcall.
local DataStoreService = game:GetService("DataStoreService")
local wins = DataStoreService:GetOrderedDataStore("Wins")
while true do
	local ok, pages = pcall(function()
		return wins:GetSortedAsync(false, 10)
	end)
	if ok then
		for rank, entry in pages:GetCurrentPage() do
			print(rank, entry.key, entry.value)
		end
	end
	task.wait(120)
end
