-- @remote NamePet
-- @kind Event
-- @expect TEXT_NOT_FILTERED
-- @baseline "Buddy"
-- Planted bug: length-checked and rate-limited, but the pet's name tag shows raw player text to everyone.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local last = {}

Remotes.NamePet.OnServerEvent:Connect(function(player, petName)
	if last[player] and os.clock() - last[player] < 2 then return end
	last[player] = os.clock()
	if typeof(petName) ~= "string" or #petName == 0 or #petName > 20 then return end
	local pet = workspace.Pets:FindFirstChild(player.Name)
	if pet then
		pet.Head.NameTag.TextLabel.Text = petName
	end
end)
