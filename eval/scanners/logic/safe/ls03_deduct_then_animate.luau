-- @path ServerScriptService.Crates
local Remotes = game:GetService("ReplicatedStorage").Remotes
local COST = 50
Remotes.Open.OnServerEvent:Connect(function(player)
	local coins = player.leaderstats.Coins
	if coins.Value < COST then return end
	coins.Value -= COST
	task.spawn(function()
		task.wait(3)
		Remotes.CrateOpened:FireClient(player, "Hat")
	end)
end)
