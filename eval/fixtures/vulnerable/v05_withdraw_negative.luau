-- @remote Withdraw
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE
-- @baseline 10
-- Planted bug: upper bound only, so negative withdrawals mint money.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local cooldown = {}

Remotes.Withdraw.OnServerEvent:Connect(function(player, amount)
	if typeof(amount) ~= "number" then return end
	if cooldown[player] and os.clock() - cooldown[player] < 0.25 then return end
	cooldown[player] = os.clock()
	local bank = player:GetAttribute("Bank") or 0
	if amount > bank then return end
	player:SetAttribute("Bank", bank - amount)
	player.leaderstats.Coins.Value += amount
end)
