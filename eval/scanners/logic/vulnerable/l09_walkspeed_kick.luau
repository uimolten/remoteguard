-- @path ServerScriptService.AntiCheat
-- @expect SERVER_WALKSPEED_CHECK
local Players = game:GetService("Players")
while task.wait(1) do
	for _, player in Players:GetPlayers() do
		local hum = player.Character and player.Character:FindFirstChildOfClass("Humanoid")
		if hum and hum.WalkSpeed > 20 then
			player:Kick("Speed hacking")
		end
	end
end
