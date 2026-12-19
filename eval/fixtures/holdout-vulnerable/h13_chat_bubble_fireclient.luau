-- @remote SayBubble
-- @kind Event
-- @expect TEXT_NOT_FILTERED
-- @baseline "hi everyone"
-- Planted bug: a custom chat bubble relays raw text to every other player one by one.
local Players = game:GetService("Players")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local lastSaid = {}

Remotes.SayBubble.OnServerEvent:Connect(function(speaker, message)
	if lastSaid[speaker] and os.clock() - lastSaid[speaker] < 1 then return end
	lastSaid[speaker] = os.clock()
	if type(message) ~= "string" or #message > 150 then return end
	for _, other in Players:GetPlayers() do
		if other ~= speaker then
			Remotes.ShowBubble:FireClient(other, speaker, message)
		end
	end
end)
