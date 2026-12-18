-- @path ServerScriptService.Data
-- @class Script
-- @expect
-- Held-out v2 safe: ProfileStore handles session locking, retries and shutdown saves.
local Players = game:GetService("Players")
local ProfileStore = require(game:GetService("ServerScriptService").Packages.ProfileStore)

local Store = ProfileStore.New("PlayerData", { Coins = 0, Items = {} })
local Profiles = {}

Players.PlayerAdded:Connect(function(player)
	local profile = Store:StartSessionAsync(tostring(player.UserId), {
		Cancel = function()
			return player.Parent ~= Players
		end,
	})
	if not profile then
		player:Kick("Data failed to load, please rejoin")
		return
	end
	profile:AddUserId(player.UserId)
	profile:Reconcile()
	profile.OnSessionEnd:Connect(function()
		Profiles[player] = nil
		player:Kick("Data loaded elsewhere")
	end)
	if player.Parent == Players then
		Profiles[player] = profile
	else
		profile:EndSession()
	end
end)

Players.PlayerRemoving:Connect(function(player)
	local profile = Profiles[player]
	if profile then profile:EndSession() end
end)
