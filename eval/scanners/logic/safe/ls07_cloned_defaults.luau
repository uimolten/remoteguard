-- @path ServerScriptService.Stats
local DEFAULTS = { Coins = 0, Level = 1 }
local cache = {}
return {
	setup = function(player, saved)
		cache[player.UserId] = saved or table.clone(DEFAULTS)
	end,
}
