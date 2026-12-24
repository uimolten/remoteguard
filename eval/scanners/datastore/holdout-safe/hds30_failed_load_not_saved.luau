-- @path ServerScriptService.Saves
local saves = game:GetService("DataStoreService"):GetDataStore("Saves_v2")
local session, loaded = {}, {}
local function loadSave(plr)
	local success, result = pcall(function()
		return saves:GetAsync(tostring(plr.UserId))
	end)
	session[plr] = (success and result) or { Cash = 0 }
	loaded[plr] = success
end
local function writeSave(plr)
	if not loaded[plr] then return end
	pcall(function()
		saves:UpdateAsync(tostring(plr.UserId), function(prev)
			if prev and prev.Server and prev.Server ~= game.JobId then return nil end
			return session[plr]
		end)
	end)
end
game.Players.PlayerAdded:Connect(loadSave)
game.Players.PlayerRemoving:Connect(writeSave)
game:BindToClose(function() for _, p in game.Players:GetPlayers() do writeSave(p) end end)
