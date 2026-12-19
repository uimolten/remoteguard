-- @remote FetchImage
-- @kind Function
-- @expect CLIENT_TO_HTTP
-- @baseline "https://example.invalid/a.png"
-- Planted bug: the server requests whatever URL the client asks for.
local HttpService = game:GetService("HttpService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.FetchImage.OnServerInvoke = function(player, url)
	if last[player] and os.clock() - last[player] < 1 then return nil end
	last[player] = os.clock()
	if typeof(url) ~= "string" then return nil end
	local ok, body = pcall(HttpService.GetAsync, HttpService, url)
	return ok and #body or nil
end
