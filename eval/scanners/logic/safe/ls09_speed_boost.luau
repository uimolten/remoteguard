-- @path ServerScriptService.Boosts
return function(player, seconds)
	local hum = player.Character and player.Character:FindFirstChildOfClass("Humanoid")
	if not hum then return end
	hum.WalkSpeed = 24
	task.delay(seconds, function()
		if hum.WalkSpeed > 16 then hum.WalkSpeed = 16 end
	end)
end
