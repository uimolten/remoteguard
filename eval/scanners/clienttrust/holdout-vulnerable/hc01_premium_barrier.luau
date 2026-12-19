-- @path StarterPlayer.StarterPlayerScripts.PremiumZone
-- @class LocalScript
-- @expect CLIENT_SIDE_GATE
-- Planted: a Premium-only zone whose barrier is only removed on the client.
local Players = game:GetService("Players")
local player = Players.LocalPlayer
local barrier = workspace:WaitForChild("PremiumZone"):WaitForChild("Barrier")

local function refresh()
	if player.MembershipType == Enum.MembershipType.Premium then
		barrier.CanCollide = false
		barrier.Transparency = 1
	end
end

refresh()
Players.PlayerMembershipChanged:Connect(refresh)
