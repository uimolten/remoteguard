-- @remote WarpTo
-- @kind Event
-- @expect CLIENT_SETS_POSITION
-- @baseline Vector3.new(0, 10, 0)
-- Planted bug: an AI-written "fast travel" that moves the character to any position the client sends.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.WarpTo.OnServerEvent:Connect(function(player, destination)
	if last[player] and os.clock() - last[player] < 1 then return end
	last[player] = os.clock()
	if typeof(destination) ~= "Vector3" or destination ~= destination then return end
	local character = player.Character
	if character then
		character:PivotTo(CFrame.new(destination + Vector3.new(0, 3, 0)))
	end
end)
