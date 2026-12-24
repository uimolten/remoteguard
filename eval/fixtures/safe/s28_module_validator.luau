-- @remote Deposit
-- @kind Event
-- @expect 
-- @baseline 10
local Remotes = game:GetService("ReplicatedStorage").Remotes
local Bank = require(game:GetService("ServerScriptService").Bank)
local last = {}
local function positiveInt(n, max)
	return typeof(n) == "number" and n == n and n >= 1 and n <= max and n % 1 == 0
end
Remotes.Deposit.OnServerEvent:Connect(function(player, amount)
	local now = os.clock()
	if now - (last[player] or 0) < 0.5 then return end
	last[player] = now
	if not positiveInt(amount, 1000) then return end
	local data = Bank.get(player)
	if data.Coins < amount then return end
	data.Coins -= amount
	data.Banked += amount
end)
