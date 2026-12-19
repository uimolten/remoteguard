-- @remote SetBio
-- @kind Event
-- @expect TEXT_NOT_FILTERED
-- @baseline "I like trains"
-- Planted bug: a replicated attribute that the overhead GUI shows to everyone.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local limiter = {}

Remotes.SetBio.OnServerEvent:Connect(function(player, bio)
	if limiter[player] and os.clock() - limiter[player] < 3 then return end
	limiter[player] = os.clock()
	if typeof(bio) ~= "string" or #bio > 80 then return end
	player:SetAttribute("Bio", bio)
end)
