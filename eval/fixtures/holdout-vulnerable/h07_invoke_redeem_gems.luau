-- @remote RedeemCode
-- @kind Function
-- @expect TRUSTED_CLIENT_VALUE
-- @baseline "WELCOME", 50
-- Held-out v2: RemoteFunction; the code is checked but the client also says how many gems it is worth.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Redeem = ReplicatedStorage.Remotes.RedeemCode

local CODES = { WELCOME = true, SUMMER = true }
local used = {}

Redeem.OnServerInvoke = function(player, code, gems)
	if typeof(code) ~= "string" or not CODES[code] then
		return "Invalid code"
	end
	used[player.UserId] = used[player.UserId] or {}
	if used[player.UserId][code] then
		return "Already used"
	end
	used[player.UserId][code] = true
	player.leaderstats.Gems.Value += gems
	return "Redeemed!"
end
