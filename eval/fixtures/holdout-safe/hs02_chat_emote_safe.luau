-- @remote Emote
-- @kind Event
-- @baseline "wave"
-- Held-out safe: enum whitelist, cooldown, only plays on the caller's character.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local EMOTES = { wave = "rbxassetid://1", dance = "rbxassetid://2" }
local lastEmote = {}

Remotes.Emote.OnServerEvent:Connect(function(player, emoteName)
	if lastEmote[player] and os.clock() - lastEmote[player] < 2 then return end
	lastEmote[player] = os.clock()
	local animId = EMOTES[emoteName]
	if not animId then return end
	player:SetAttribute("CurrentEmote", emoteName)
end)
