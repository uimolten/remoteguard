-- @path ServerScriptService.Trades
-- @expect INVOKE_CLIENT
local confirm = game.ReplicatedStorage.ConfirmTrade
local Trades = {}
function Trades.start(a, b, offer)
	local accepted = confirm:InvokeClient(b, offer)
	if accepted then
		Trades.swap(a, b, offer)
	end
end
function Trades.swap(a, b, offer) end
return Trades
