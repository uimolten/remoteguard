-- @remote UpdateSign
-- @kind Event
-- @expect
-- @baseline "Welcome to my shop"
-- Safe: SafeText filters it; nothing is shown if filtering fails.
local ServerScriptService = game:GetService("ServerScriptService")
local SafeText = require(ServerScriptService.RemoteGuard.SafeText)
local RateLimiter = require(ServerScriptService.RemoteGuard.RateLimiter)
local Remotes = game:GetService("ReplicatedStorage").Remotes
local signLimit = RateLimiter.new(0.2, 1)

Remotes.UpdateSign.OnServerEvent:Connect(function(player, text)
	if not signLimit:allow(player) then return end
	local shown = SafeText.forBroadcast(text, player, 120)
	if not shown then return end
	Remotes.SignChanged:FireAllClients(player.UserId, shown)
end)
