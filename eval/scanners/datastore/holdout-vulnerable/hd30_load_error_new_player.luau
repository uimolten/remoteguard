-- @path ServerScriptService.Saves
-- @expect DS_LOAD_FAIL_SAVES_DEFAULTS
local DSS = game:GetService("DataStoreService")
local saves = DSS:GetDataStore("Saves_v2")
local session = {}

local function loadSave(plr)
	local success, result = pcall(function()
		return saves:GetAsync(tostring(plr.UserId))
	end)
	if success and result then
		session[plr] = result
	else
		session[plr] = { Cash = 0, Rebirths = 0 }
	end
end

local function writeSave(plr)
	local success, err = pcall(function()
		saves:UpdateAsync(tostring(plr.UserId), function(prev)
			prev = prev or {}
			for k, v in session[plr] do prev[k] = v end
			return prev
		end)
	end)
	if not success then warn(err) end
end
game.Players.PlayerAdded:Connect(loadSave)
game.Players.PlayerRemoving:Connect(writeSave)
game:BindToClose(function() for _, p in game.Players:GetPlayers() do writeSave(p) end end)
