-- @path Workspace.Vehicles.Jeep.Body.DriverSeat.SeatScript
-- @class Script
-- Safe: a legit script deep inside a vehicle model (reported only as a low "look at this").
local seat = script.Parent
seat:GetPropertyChangedSignal("Occupant"):Connect(function()
	local humanoid = seat.Occupant
	if humanoid then
		seat:SetNetworkOwner(game:GetService("Players"):GetPlayerFromCharacter(humanoid.Parent))
	end
end)
