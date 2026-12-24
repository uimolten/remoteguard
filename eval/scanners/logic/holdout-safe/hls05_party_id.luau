-- @path ServerScriptService.Party
game.Players.PlayerAdded:Connect(function(plr)
	local info = plr:GetJoinData().TeleportData
	local party = type(info) == "table" and info.partyId
	if type(party) == "string" and #party < 40 then
		plr:SetAttribute("PartyId", party)
	end
end)
