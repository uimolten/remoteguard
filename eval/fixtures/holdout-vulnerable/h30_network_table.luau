-- @remote DonateToGuild
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE
-- @baseline 50
local Network = require(game.ReplicatedStorage.Shared.Network)
local GuildService = {}
GuildService.banks = {}

function GuildService:Deposit(plr, guildId, sum)
	self.banks[guildId] = (self.banks[guildId] or 0) + sum
	plr.leaderstats.Gold.Value -= sum
end

Network:Listen("DonateToGuild", function(plr, sum)
	GuildService:Deposit(plr, plr:GetAttribute("Guild"), sum)
end)

return GuildService
