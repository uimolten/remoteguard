-- @remote SetSignText
-- @kind Event
-- @expect CLIENT_INSTANCE_TRUST, UNBOUNDED_STRING
-- @baseline workspace.__RemoteGuardVictim.OwnedPart, "hello"
-- Planted bug: edits any sign, unfiltered, unbounded text.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.SetSignText.OnServerEvent:Connect(function(player, sign, text)
	if last[player] and os.clock() - last[player] < 1 then return end
	last[player] = os.clock()
	sign:SetAttribute("Text", text)
	sign.Name = text
end)
