-- @path ServerScriptService.Pets
-- @expect CHECK_THEN_WAIT
local Remotes = game:GetService("ReplicatedStorage").Remotes
local EGG_COST = 250

local function rollPet(player)
	local ok, luck = pcall(function()
		return game:GetService("MarketplaceService"):UserOwnsGamePassAsync(player.UserId, 123)
	end)
	return (ok and luck) and "Dragon" or "Cat"
end

Remotes.Hatch.OnServerEvent:Connect(function(player)
	local coins = player.leaderstats.Coins.Value
	if coins < EGG_COST then return end
	local pet = rollPet(player)
	player.leaderstats.Coins.Value = coins - EGG_COST
	local clone = game:GetService("ServerStorage").Pets[pet]:Clone()
	clone.Parent = player.Backpack
end)
