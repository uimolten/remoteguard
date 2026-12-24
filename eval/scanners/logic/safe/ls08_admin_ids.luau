-- @path ServerScriptService.Admin
local ADMINS = { 12345678, 87654321 }
return function(player)
	return table.find(ADMINS, player.UserId) ~= nil
end
