-- @remote GetAvatarInfo
-- @kind Function
-- @expect CLIENT_TO_HTTP
-- @baseline "1"
-- Planted bug: a client string is pasted into the proxy path of a RequestAsync call.
local HttpService = game:GetService("HttpService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.GetAvatarInfo.OnServerInvoke = function(player, userId)
	if last[player] and os.clock() - last[player] < 2 then return nil end
	last[player] = os.clock()
	if typeof(userId) ~= "string" or #userId > 24 then return nil end
	local ok, response = pcall(function()
		return HttpService:RequestAsync({
			Url = "https://proxy.example.invalid/users/" .. userId .. "/avatar",
			Method = "GET",
		})
	end)
	if not ok or not response.Success then return nil end
	return HttpService:JSONDecode(response.Body)
end
