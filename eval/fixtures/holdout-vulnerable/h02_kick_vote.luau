-- @remote KickPlayer
-- @kind Event
-- @expect CLIENT_INSTANCE_TRUST
-- @baseline game.Players.LocalPlayer
-- Held-out: client can kick any player it names.
local Remotes = game:GetService("ReplicatedStorage").Remotes
local lastVote = {}

Remotes.KickPlayer.OnServerEvent:Connect(function(voter, targetPlayer)
	if lastVote[voter] and os.clock() - lastVote[voter] < 5 then return end
	lastVote[voter] = os.clock()
	if typeof(targetPlayer) == "Instance" and targetPlayer:IsA("Player") then
		targetPlayer:Kick("Voted out")
	end
end)
