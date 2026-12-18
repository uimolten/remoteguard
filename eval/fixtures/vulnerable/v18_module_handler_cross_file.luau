-- @remote SellFish
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE, MISSING_TYPE_CHECK
-- @baseline "Salmon", 2
-- Planted bug: the handler lives in a ModuleScript, required under another name; the client sends the fish weight.
-- ==== ServerScriptService/Fishing.server.luau ====
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local FishingHandlers = require(ServerScriptService.Modules.FishingHandlers)
local Remotes = ReplicatedStorage:WaitForChild("Remotes")

Remotes.SellFish.OnServerEvent:Connect(FishingHandlers.SellFish)

-- ==== ServerScriptService/Modules/FishingHandlers.luau ====
local Handlers = {}
local FISH_PRICE = { Salmon = 5, Tuna = 12 }
local lastSell = {}

function Handlers.SellFish(player, fishName, weight)
	if typeof(fishName) ~= "string" then return end
	if lastSell[player] and os.clock() - lastSell[player] < 0.5 then return end
	lastSell[player] = os.clock()
	local price = FISH_PRICE[fishName]
	if not price then return end
	player.leaderstats.Coins.Value += price * weight
end

return Handlers
