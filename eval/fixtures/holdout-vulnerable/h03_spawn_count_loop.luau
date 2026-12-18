-- @remote SpawnMinions
-- @kind Event
-- @expect MISSING_NUMERIC_VALIDATION
-- @baseline 3
-- Held-out: loop count from the client freezes the server.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local ServerStorage = game:GetService("ServerStorage")
local busy = {}

Remotes.SpawnMinions.OnServerEvent:Connect(function(player, count)
	if typeof(count) ~= "number" then return end
	if busy[player] and os.clock() - busy[player] < 3 then return end
	busy[player] = os.clock()
	for i = 1, count do
		local minion = ServerStorage.Minion:Clone()
		minion.Parent = workspace
	end
end)
