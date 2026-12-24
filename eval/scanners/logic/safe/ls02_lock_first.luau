-- @path ServerScriptService.Pets
local Remotes = game:GetService("ReplicatedStorage").Remotes
local busy = {}
local EGG_COST = 250
Remotes.Hatch.OnServerEvent:Connect(function(player)
	if busy[player] then return end
	busy[player] = true
	local coins = player.leaderstats.Coins
	if coins.Value >= EGG_COST then
		task.wait(1)
		coins.Value -= EGG_COST
	end
	busy[player] = nil
end)
