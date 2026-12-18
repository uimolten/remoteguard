-- @remote DeleteBlock
-- @kind Event
-- @expect CLIENT_INSTANCE_TRUST
-- @baseline workspace.__RemoteGuardVictim.OwnedPart
-- Planted bug: checks the class but not who owns the block.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.DeleteBlock.OnServerEvent:Connect(function(player, block)
	if typeof(block) ~= "Instance" or not block:IsA("BasePart") then return end
	local now = os.clock()
	if last[player] and now - last[player] < 0.1 then return end
	last[player] = now
	block:Destroy()
end)
