-- @path StarterGui.Clicker.Button.LocalScript
-- @class LocalScript
-- @expect CLIENT_ONLY_CHANGE
-- Planted: coins awarded in a LocalScript; the server never sees them and they never save.
local Players = game:GetService("Players")
local player = Players.LocalPlayer

script.Parent.MouseButton1Click:Connect(function()
	player.leaderstats.Coins.Value += 1
end)
