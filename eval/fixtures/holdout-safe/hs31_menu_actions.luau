-- @remote MenuAction
-- @kind Event
-- @expect 
-- @baseline "open"
local last = {}
local menu = {}
function menu.open(plr) plr:SetAttribute("MenuOpen", true) end
function menu.close(plr) plr:SetAttribute("MenuOpen", false) end
local PUBLIC = { open = menu.open, close = menu.close }

game.ReplicatedStorage.Remotes.MenuAction.OnServerEvent:Connect(function(plr, what)
	if last[plr] and os.clock() - last[plr] < 0.1 then return end
	last[plr] = os.clock()
	local fn = type(what) == "string" and PUBLIC[what]
	if fn then
		fn(plr)
	end
end)
