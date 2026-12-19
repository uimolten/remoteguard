-- @remote RespawnAt
-- @kind Event
-- @expect CLIENT_SETS_POSITION
-- @baseline Vector3.new(10, 5, 10)
-- Planted bug: "respawn where you clicked" moves the character with SetPrimaryPartCFrame to any client position.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local cooldowns = {}

Remotes.RespawnAt.OnServerEvent:Connect(function(plr, spot)
	if cooldowns[plr.UserId] and tick() - cooldowns[plr.UserId] < 3 then return end
	cooldowns[plr.UserId] = tick()
	if typeof(spot) ~= "Vector3" then return end
	plr:LoadCharacter()
	local char = plr.Character or plr.CharacterAdded:Wait()
	char:SetPrimaryPartCFrame(CFrame.new(spot))
end)
