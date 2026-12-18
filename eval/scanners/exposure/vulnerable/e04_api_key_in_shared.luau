-- @path ReplicatedStorage.Shared.Analytics
-- @class ModuleScript
-- @expect EXPOSED_SECRET
-- Planted: an analytics API key in a shared module. (Fake key for testing.)
local Analytics = {}
Analytics.API_KEY = "rg_fake_0123456789abcdefABCDEF"
function Analytics.event(name)
	print("event", name)
end
return Analytics
