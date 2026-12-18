-- @path ServerScriptService.Data
-- @class Script
-- Safe: ProfileStore handles session locking, retries and BindToClose.
local Players = game:GetService("Players")
local ProfileStore = require(game:GetService("ServerScriptService").Packages.ProfileStore)
local PlayerStore = ProfileStore.New("PlayerData", { Coins = 0, Items = {} })
local profiles = {}

Players.PlayerAdded:Connect(function(player)
	local profile = PlayerStore:StartSessionAsync("player_" .. player.UserId, {
		Cancel = function() return player.Parent ~= Players end,
	})
	if not profile then player:Kick("Data failed to load") return end
	profile:AddUserId(player.UserId)
	profile:Reconcile()
	profile.OnSessionEnd:Connect(function()
		profiles[player] = nil
		player:Kick("Session ended")
	end)
	profiles[player] = profile
end)

Players.PlayerRemoving:Connect(function(player)
	local profile = profiles[player]
	if profile then profile:EndSession() end
end)
