-- @remote EquipTool
-- @kind Event
-- @expect CLIENT_INSTANCE_TRUST
-- @baseline workspace.__RemoteGuardVictim.OwnedPart
-- Planted bug: clones whatever instance the client points at (admin tools included).
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.EquipTool.OnServerEvent:Connect(function(player, tool)
	if last[player] and os.clock() - last[player] < 1 then return end
	last[player] = os.clock()
	if tool and tool:IsA("Tool") then
		tool:Clone().Parent = player.Backpack
	end
end)
