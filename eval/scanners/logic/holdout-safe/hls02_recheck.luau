-- @path ServerScriptService.Upgrades
local Upgrades = {}
function Upgrades.buy(plr, cost)
	local cash = plr.leaderstats.Cash
	if cash.Value < cost then return false end
	local ok, allowed = pcall(function()
		return game:GetService("PolicyService"):GetPolicyInfoForPlayerAsync(plr)
	end)
	if not ok or not allowed then return false end
	if cash.Value < cost then return false end
	cash.Value -= cost
	return true
end
return Upgrades
