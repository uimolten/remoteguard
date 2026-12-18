--!strict
--[[
	SafeDataStore (RemoteGuard security module)

	Put this ModuleScript in ServerScriptService.RemoteGuard.SafeDataStore.
	- Writes go through UpdateAsync (never SetAsync), so a write is based on the latest saved value.
	- Every call is wrapped in pcall and retried with backoff.
	- :bindToClose(saveAll) saves everyone when the server shuts down.
	It does not do session locking. If players can join two servers at once (teleports,
	quick rejoins), use a session-locking library such as ProfileStore to prevent item duplication.

	local SafeDataStore = require(game:GetService("ServerScriptService").RemoteGuard.SafeDataStore)
	local store = SafeDataStore.new("PlayerData")
	local ok = store:update("player_" .. player.UserId, function(old)
		old = old or { Coins = 0 }
		old.Coins = serverCoins[player]
		return old
	end)
]]

local DataStoreService = game:GetService("DataStoreService")

local SafeDataStore = {}
SafeDataStore.__index = SafeDataStore

export type SafeDataStore = typeof(setmetatable({} :: { store: GlobalDataStore, retries: number }, SafeDataStore))

function SafeDataStore.new(name: string, retries: number?): SafeDataStore
	return setmetatable({ store = DataStoreService:GetDataStore(name), retries = retries or 3 }, SafeDataStore)
end

local function attempt<T>(retries: number, fn: () -> T): (boolean, T | string)
	local lastError: string = "unknown error"
	for i = 1, retries do
		local ok, result = pcall(fn)
		if ok then
			return true, result
		end
		lastError = tostring(result)
		if i < retries then
			task.wait(2 ^ (i - 1))
		end
	end
	warn("SafeDataStore failed after " .. retries .. " tries: " .. lastError)
	return false, lastError
end

--- Read a key. Returns ok, value.
function SafeDataStore.get(self: SafeDataStore, key: string): (boolean, any)
	return attempt(self.retries, function()
		return self.store:GetAsync(key)
	end)
end

--- Change a key with UpdateAsync. `transform(old)` returns the new value (or nil to cancel). Returns ok, newValue.
function SafeDataStore.update(self: SafeDataStore, key: string, transform: (any) -> any): (boolean, any)
	return attempt(self.retries, function()
		return self.store:UpdateAsync(key, transform)
	end)
end

--- Save everyone on shutdown. `saveAll` should save each player (e.g. with :update) and return when done.
function SafeDataStore.bindToClose(saveAll: () -> ())
	game:BindToClose(function()
		local done = false
		task.spawn(function()
			saveAll()
			done = true
		end)
		local started = os.clock()
		while not done and os.clock() - started < 25 do
			task.wait(0.1)
		end
	end)
end

return SafeDataStore
