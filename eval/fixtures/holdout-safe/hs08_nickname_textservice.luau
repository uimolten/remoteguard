-- @remote SetNickname
-- @kind Event
-- @baseline "Speedy"
-- Safe: filtered with TextService before it goes on the nametag.
local TextService = game:GetService("TextService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.SetNickname.OnServerEvent:Connect(function(player, nick)
	if last[player] and os.clock() - last[player] < 5 then return end
	last[player] = os.clock()
	if typeof(nick) ~= "string" or #nick == 0 or #nick > 20 then return end
	local ok, filtered = pcall(function()
		local result = TextService:FilterStringAsync(nick, player.UserId)
		return result:GetNonChatStringForBroadcastAsync()
	end)
	if not ok then return end
	local head = player.Character and player.Character:FindFirstChild("Head")
	if head and head:FindFirstChild("Nametag") then
		head.Nametag.Label.Text = filtered
	end
end)
