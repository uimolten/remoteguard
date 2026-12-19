-- @path StarterGui.Menu.Travel.LocalScript
-- @class LocalScript
-- Safe: the client asks the server to travel; no client-side ownership check decides anything.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Travel = ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("TravelTo")

for _, button in script.Parent:GetChildren() do
	if button:IsA("TextButton") then
		button.MouseButton1Click:Connect(function()
			Travel:FireServer(button.Name)
		end)
	end
end
