-- @path ServerScriptService.Visits
-- @class Script
-- @expect
-- Held-out v2 safe: a global visit counter (not player data) updated with UpdateAsync in pcall.
local store = game:GetService("DataStoreService"):GetDataStore("Global")
local pending = 0

game:GetService("Players").PlayerAdded:Connect(function()
	pending += 1
end)

local function flush()
	if pending == 0 then return end
	local n = pending
	pending = 0
	local ok = pcall(function()
		store:UpdateAsync("visits", function(old)
			return (old or 0) + n
		end)
	end)
	if not ok then pending += n end
end

task.spawn(function()
	while true do
		task.wait(60)
		flush()
	end
end)
game:BindToClose(flush)
