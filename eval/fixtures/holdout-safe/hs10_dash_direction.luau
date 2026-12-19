-- @remote Dash
-- @kind Event
-- @baseline Vector3.new(1, 0, 0)
-- Safe: the client sends a direction; the server turns the character to face it and gives a fixed push.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local RemoteValidator = require(game:GetService("ServerScriptService").RemoteGuard.RemoteValidator)
local RateLimiter = require(game:GetService("ServerScriptService").RemoteGuard.RateLimiter)
local dashLimiter = RateLimiter.new(0.5, 1)
local DASH_SPEED = 60

Remotes.Dash.OnServerEvent:Connect(function(player, direction)
	if not dashLimiter:allow(player) then return end
	if not RemoteValidator.unitVector(direction) then return end
	local flat = Vector3.new(direction.X, 0, direction.Z)
	if flat.Magnitude < 0.1 then return end
	local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
	if not root then return end
	root.CFrame = CFrame.lookAt(root.Position, root.Position + flat)
	root.AssemblyLinearVelocity = flat.Unit * DASH_SPEED
end)
