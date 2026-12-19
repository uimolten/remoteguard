-- @remote GoToCheckpoint
-- @kind Event
-- @expect
-- @baseline 1
-- Safe: the client picks a checkpoint it has unlocked; the server owns the positions.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local Checkpoints = workspace:WaitForChild("Checkpoints")
local last = {}

Remotes.GoToCheckpoint.OnServerEvent:Connect(function(player, stage)
	if last[player] and os.clock() - last[player] < 1 then return end
	last[player] = os.clock()
	if typeof(stage) ~= "number" or stage ~= stage or stage % 1 ~= 0 or stage < 1 then return end
	local reached = player:GetAttribute("Stage") or 1
	if stage > reached then return end
	local pad = Checkpoints:FindFirstChild(tostring(stage))
	local character = player.Character
	if pad and character then
		character:PivotTo(pad.CFrame + Vector3.new(0, 4, 0))
	end
end)
