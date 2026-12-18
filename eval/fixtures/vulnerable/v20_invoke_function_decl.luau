-- @remote RedeemCode
-- @kind Function
-- @expect NO_RATE_LIMIT, NO_STATE_CHECK
-- @baseline "WELCOME"
-- Planted bug: codes can be brute-forced and redeemed again and again.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Remotes = ReplicatedStorage:WaitForChild("Remotes")
local CODES = { WELCOME = 100, SUMMER = 250 }

function Remotes.RedeemCode.OnServerInvoke(player, code)
	if typeof(code) ~= "string" or #code > 20 then return false end
	local reward = CODES[code]
	if not reward then return false end
	player.leaderstats.Coins.Value += reward
	return true
end
