-- @path ServerScriptService.Round
-- @expect INVOKE_CLIENT
local Players = game:GetService("Players")
local askVote = game:GetService("ReplicatedStorage").AskVote

local function collectVotes()
	local votes = {}
	for _, player in Players:GetPlayers() do
		votes[player] = askVote:InvokeClient(player)
	end
	return votes
end

while true do
	collectVotes()
	task.wait(60)
end
