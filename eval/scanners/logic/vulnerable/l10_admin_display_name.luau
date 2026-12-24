-- @path ServerScriptService.Admin
-- @expect ADMIN_BY_NAME
local Admins = { ["Builder"] = true }
game:GetService("Players").PlayerAdded:Connect(function(player)
	player.Chatted:Connect(function(msg)
		if Admins[player.DisplayName] and msg == "/shutdown" then
			for _, p in game:GetService("Players"):GetPlayers() do p:Kick("Closing") end
		end
	end)
end)
