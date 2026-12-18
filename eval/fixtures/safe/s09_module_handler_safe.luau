-- @remote SellFishSafe
-- @kind Event
-- @baseline "Salmon"
-- Safe: handler in a ModuleScript; price and weight come from the server's own inventory record.
-- ==== ServerScriptService/Fishing.server.luau ====
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local FishingHandlers = require(ServerScriptService.Modules.FishingHandlers)
local Remotes = ReplicatedStorage:WaitForChild("Remotes")

Remotes.SellFishSafe.OnServerEvent:Connect(FishingHandlers.SellFish)

-- ==== ServerScriptService/Modules/FishingHandlers.luau ====
local Handlers = {}
local FISH_PRICE = { Salmon = 5, Tuna = 12 }
local lastSell = {}

function Handlers.SellFish(player, fishName)
	if typeof(fishName) ~= "string" or #fishName > 32 then return end
	if lastSell[player] and os.clock() - lastSell[player] < 0.5 then return end
	lastSell[player] = os.clock()
	local price = FISH_PRICE[fishName]
	local fish = player.Fish:FindFirstChild(fishName)
	if not price or not fish then return end
	local weight = fish:GetAttribute("Weight") or 1
	fish:Destroy()
	player.leaderstats.Coins.Value += price * weight
end

return Handlers
