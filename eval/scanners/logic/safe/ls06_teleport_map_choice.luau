-- @path ServerScriptService.Arrive
local MAPS = { Desert = true, Forest = true }
game:GetService("Players").PlayerAdded:Connect(function(player)
	local data = player:GetJoinData().TeleportData
	local map = type(data) == "table" and data.map
	if type(map) == "string" and MAPS[map] then
		workspace:SetAttribute("Map", map)
	end
end)
