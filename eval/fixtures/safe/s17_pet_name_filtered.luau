-- @remote NamePet
-- @kind Event
-- @expect
-- @baseline "Buddy"
-- Safe: filtered with TextService before it is shown.
local TextService = game:GetService("TextService")
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.NamePet.OnServerEvent:Connect(function(player, petName)
	if last[player] and os.clock() - last[player] < 2 then return end
	last[player] = os.clock()
	if typeof(petName) ~= "string" or #petName == 0 or #petName > 20 then return end
	local ok, shown = pcall(function()
		local result = TextService:FilterStringAsync(petName, player.UserId)
		return result:GetNonChatStringForBroadcastAsync()
	end)
	if not ok then return end
	local pet = workspace.Pets:FindFirstChild(player.Name)
	if pet then
		pet.Head.NameTag.TextLabel.Text = shown
	end
end)
