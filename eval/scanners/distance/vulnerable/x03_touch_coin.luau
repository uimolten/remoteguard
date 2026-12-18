-- @path Workspace.Coins.Script
-- @class Script
-- @expect INTERACTION_NO_DISTANCE_CHECK
-- Planted: coin pickups any exploiter can "touch" from across the map.
local Players = game:GetService("Players")
for _, coin in script.Parent:GetChildren() do
	if coin:IsA("BasePart") then
		coin.Touched:Connect(function(hit)
			local player = Players:GetPlayerFromCharacter(hit.Parent)
			if player and coin.Transparency == 0 then
				coin.Transparency = 1
				player.leaderstats.Coins.Value += 1
				task.delay(10, function() coin.Transparency = 0 end)
			end
		end)
	end
end
