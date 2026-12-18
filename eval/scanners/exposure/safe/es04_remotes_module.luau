-- @path ReplicatedStorage.Shared.Remotes
-- @class ModuleScript
-- Safe: a shared module that only finds remotes.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local folder = ReplicatedStorage:WaitForChild("Remotes")
return setmetatable({}, {
	__index = function(_, name)
		return folder:WaitForChild(name)
	end,
})
