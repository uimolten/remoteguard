-- @remote BuyUpgrade
-- @kind Function
-- @baseline "Speed"
-- Held-out safe: level-based server price, balance check, max level, cooldown.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local UPGRADES = { Speed = { base = 100, max = 10 }, Jump = { base = 150, max = 5 } }
local lastBuy = {}

Remotes.BuyUpgrade.OnServerInvoke = function(player, upgradeId)
	if lastBuy[player] and os.clock() - lastBuy[player] < 0.3 then return false end
	lastBuy[player] = os.clock()
	local def = UPGRADES[upgradeId]
	if not def then return false end
	local level = player:GetAttribute(upgradeId .. "Level") or 0
	if level >= def.max then return false end
	local cost = def.base * (level + 1)
	local coins = player.leaderstats.Coins
	if coins.Value < cost then return false end
	coins.Value -= cost
	player:SetAttribute(upgradeId .. "Level", level + 1)
	return true
end
