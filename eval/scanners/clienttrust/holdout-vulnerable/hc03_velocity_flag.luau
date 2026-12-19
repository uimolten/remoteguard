-- @path StarterPlayer.StarterCharacterScripts.FlyDetect
-- @class LocalScript
-- @expect CLIENT_SIDE_ANTICHEAT
-- Planted: a client-side fly detector that reports the player to the server.
local RunService = game:GetService("RunService")
local root = script.Parent:WaitForChild("HumanoidRootPart")
local Flag = game:GetService("ReplicatedStorage"):WaitForChild("Remotes"):WaitForChild("FlagCheater")

RunService.Heartbeat:Connect(function()
	if root.AssemblyLinearVelocity.Magnitude > 150 then
		Flag:FireServer("fly")
	end
end)
