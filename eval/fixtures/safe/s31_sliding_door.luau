-- @remote ToggleDoor
-- @kind Event
-- @baseline workspace.Doors.Front
-- The slide direction is an attribute the server put on the door, and both statements on one line use server data.
local last, state = {}, {}
local function slide(door)
	local axis = door:GetAttribute("SlideAxis")
	local goal = CFrame.new(axis * 4)
	workspace.DoorParts[door.Name].CFrame = goal
end
game.ReplicatedStorage.ToggleDoor.OnServerEvent:Connect(function(player, door)
	if typeof(door) ~= "Instance" or not door:IsDescendantOf(workspace.Doors) then return end
	if os.clock() - (last[player] or 0) < 1 then return end
	last[player] = os.clock()
	if (door.Position - player.Character.HumanoidRootPart.Position).Magnitude > 12 then return end
	state.coins = 5 state.last = door
	slide(door)
end)
