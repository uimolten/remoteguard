-- @remote GiveCoins
-- @kind Event
-- @expect 
-- @baseline 
local Remotes = game:GetService("ReplicatedStorage").Remotes
Remotes.GiveCoins.OnServerEvent:Connect(function(player)
	player:Kick("Unexpected request")
end)
