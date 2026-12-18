-- @remote AdminRun
-- @kind Event
-- @expect CODE_EXECUTION
-- @baseline "print('hi')"
-- Planted bug: the "admin check" is a name compare, and code runs from the client.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local ADMINS = { Builderman = true }

Remotes.AdminRun.OnServerEvent:Connect(function(player, source)
	if not ADMINS[player.Name] then return end
	local fn = loadstring(source)
	if fn then fn() end
end)
