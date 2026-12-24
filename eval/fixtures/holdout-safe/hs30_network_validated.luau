-- @remote DonateToGuild
-- @kind Event
-- @expect 
-- @baseline 50
local Network = require(game.ReplicatedStorage.Shared.Network)
local lastDonation = {}

local function isWholeNumber(n)
	return type(n) == "number" and n == n and n > 0 and n < 1e6 and math.floor(n) == n
end

Network:Listen("DonateToGuild", function(plr, sum)
	local t = os.clock()
	if lastDonation[plr] and t - lastDonation[plr] < 1 then return end
	lastDonation[plr] = t
	if not isWholeNumber(sum) then return end
	local gold = plr.leaderstats.Gold
	if gold.Value < sum then return end
	gold.Value -= sum
end)
