-- @path ServerScriptService.Profiles
-- @expect SHARED_DEFAULT_TABLE
local TEMPLATE = {
	Cash = 100,
	Pets = {},
}
local Profiles = {}
game.Players.PlayerAdded:Connect(function(plr)
	Profiles[plr] = TEMPLATE
end)
return Profiles
