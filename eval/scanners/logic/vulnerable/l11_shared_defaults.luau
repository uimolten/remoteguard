-- @path ServerScriptService.Stats
-- @expect SHARED_DEFAULT_TABLE
local DEFAULTS = { Coins = 0, Items = {} }
local cache = {}
local function setup(player, saved)
	cache[player.UserId] = saved or DEFAULTS
end
return { setup = setup, cache = cache }
