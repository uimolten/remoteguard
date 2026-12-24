-- @path ServerScriptService.Profiles
local TEMPLATE = { Cash = 100, Pets = {} }
local function deepCopy(t)
	local c = {}
	for k, v in t do c[k] = if type(v) == "table" then deepCopy(v) else v end
	return c
end
local Profiles = {}
game.Players.PlayerAdded:Connect(function(plr)
	Profiles[plr] = deepCopy(TEMPLATE)
end)
return Profiles
