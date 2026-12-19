-- @remote LookupProfile
-- @kind Function
-- @baseline "builderman"
-- Safe: the username is escaped before it goes into the URL, and the remote is rate-limited.
local HttpService = game:GetService("HttpService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local API = "https://stats.example.invalid/v1/profile/"
local last = {}

Remotes.LookupProfile.OnServerInvoke = function(player, username)
	if last[player] and os.clock() - last[player] < 5 then return nil end
	last[player] = os.clock()
	if typeof(username) ~= "string" or #username > 20 then return nil end
	local ok, res = pcall(function()
		return HttpService:GetAsync(API .. HttpService:UrlEncode(username))
	end)
	return ok and HttpService:JSONDecode(res) or nil
end
