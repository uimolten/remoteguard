-- @path StarterGui.AdminPanel.Main
-- @class LocalScript
-- @expect CLIENT_SIDE_GATE
-- Planted: the admin check is client-side and the panel fires the admin remote after it.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local AdminAction = ReplicatedStorage.Remotes.AdminAction
local Admins = { 1234, 5678 }
local player = Players.LocalPlayer
local panel = script.Parent

if table.find(Admins, player.UserId) then
	panel.Enabled = true
	panel.Frame.KickButton.MouseButton1Click:Connect(function()
		AdminAction:FireServer("kick", panel.Frame.Target.Text)
	end)
end
