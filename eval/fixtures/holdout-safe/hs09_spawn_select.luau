-- @remote ChooseSpawn
-- @kind Event
-- @baseline "Forest"
-- Safe: the client names a spawn; the server looks up its CFrame and checks it is unlocked.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local SPAWNS = {
	Town = workspace.Spawns.Town,
	Forest = workspace.Spawns.Forest,
}
local last = {}

Remotes.ChooseSpawn.OnServerEvent:Connect(function(player, spawnName)
	if last[player] and os.clock() - last[player] < 2 then return end
	last[player] = os.clock()
	local spawnPart = SPAWNS[spawnName]
	if not spawnPart or not player:GetAttribute("Unlocked_" .. spawnPart.Name) then return end
	local character = player.Character
	if character then
		character:PivotTo(spawnPart.CFrame + Vector3.new(0, 3, 0))
	end
end)
