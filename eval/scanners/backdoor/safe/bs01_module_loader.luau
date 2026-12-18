-- @path ServerScriptService.Main
-- @class Script
-- Safe: requires modules by path, mentions an asset id only in a comment and a sound id string.
-- Music: rbxassetid://1234567890 (asset 1234567890)
local ServerScriptService = game:GetService("ServerScriptService")
local Modules = ServerScriptService:WaitForChild("Modules")
for _, module in Modules:GetChildren() do
	if module:IsA("ModuleScript") then
		require(module).init()
	end
end
local sound = Instance.new("Sound")
sound.SoundId = "rbxassetid://1234567890"
sound.Parent = workspace
