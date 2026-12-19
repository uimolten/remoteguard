-- @remote PlayEmote
-- @kind Event
-- @expect
-- @baseline "wave"
-- Safe: only emote names from a fixed list are broadcast.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local EMOTES = { wave = true, dance = true, cheer = true }
local last = {}

Remotes.PlayEmote.OnServerEvent:Connect(function(player, emote)
	if last[player] and os.clock() - last[player] < 1 then return end
	last[player] = os.clock()
	if not EMOTES[emote] then return end
	Remotes.EmotePlayed:FireAllClients(player, emote)
end)
