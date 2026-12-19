-- @remote LookupProfile
-- @kind Function
-- @expect CLIENT_TO_HTTP
-- @baseline "builderman"
-- Planted bug: client text is pasted into the API path, so "x?admin=1" or "../keys" change the request.
local HttpService = game:GetService("HttpService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local API = "https://stats.example.invalid/v1/profile/"
local last = {}

Remotes.LookupProfile.OnServerInvoke = function(player, username)
	if last[player] and os.clock() - last[player] < 5 then return nil end
	last[player] = os.clock()
	if typeof(username) ~= "string" or #username > 20 then return nil end
	local ok, res = pcall(function()
		return HttpService:GetAsync(API .. username)
	end)
	return ok and HttpService:JSONDecode(res) or nil
end
