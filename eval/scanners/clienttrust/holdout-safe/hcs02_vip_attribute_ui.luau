-- @path StarterPlayer.StarterPlayerScripts.VipUI
-- @class LocalScript
-- Safe: reads a VIP attribute the server sets and only changes the UI.
local player = game:GetService("Players").LocalPlayer
local gui = player:WaitForChild("PlayerGui"):WaitForChild("HUD")

local function update()
	gui.VipTag.Visible = player:GetAttribute("VIP") == true
end
player:GetAttributeChangedSignal("VIP"):Connect(update)
update()
