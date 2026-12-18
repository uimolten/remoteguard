-- @remote RedeemCodeSafe
-- @kind Function
-- @baseline "WELCOME"
-- Safe: rate-limited, and each code can be redeemed once per player.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Remotes = ReplicatedStorage:WaitForChild("Remotes")
local CODES = { WELCOME = 100, SUMMER = 250 }
local lastTry = {}

function Remotes.RedeemCodeSafe.OnServerInvoke(player, code)
	if typeof(code) ~= "string" or #code > 20 then return false end
	if lastTry[player] and os.clock() - lastTry[player] < 2 then return false end
	lastTry[player] = os.clock()
	local reward = CODES[code]
	if not reward then return false end
	if player:GetAttribute("Redeemed_" .. code) then return false end
	player:SetAttribute("Redeemed_" .. code, true)
	player.leaderstats.Coins.Value += reward
	return true
end
