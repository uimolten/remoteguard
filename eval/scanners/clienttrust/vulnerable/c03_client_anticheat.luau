-- @path StarterPlayer.StarterCharacterScripts.AntiCheat
-- @class LocalScript
-- @expect CLIENT_SIDE_ANTICHEAT
-- Planted: the classic AI-written "anti exploit" that kicks from a LocalScript.
local Players = game:GetService("Players")
local player = Players.LocalPlayer
local humanoid = script.Parent:WaitForChild("Humanoid")

humanoid:GetPropertyChangedSignal("WalkSpeed"):Connect(function()
	if humanoid.WalkSpeed > 16 then
		player:Kick("Speed hacking is not allowed")
	end
end)
