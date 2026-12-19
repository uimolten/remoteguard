-- @remote GetMarketPrice
-- @kind Function
-- @baseline 42
-- Safe: a number id in the URL, type-checked and range-checked, with a per-player limit.
local HttpService = game:GetService("HttpService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local API = "https://market.example.invalid/v2"
local last = {}

Remotes.GetMarketPrice.OnServerInvoke = function(player, itemId)
	if last[player] and os.clock() - last[player] < 1 then return nil end
	last[player] = os.clock()
	if typeof(itemId) ~= "number" or itemId ~= itemId or itemId < 1 or itemId > 100000 or itemId % 1 ~= 0 then return nil end
	local ok, body = pcall(HttpService.GetAsync, HttpService, API .. "/price/" .. itemId)
	return ok and tonumber(body) or nil
end
