-- @remote GuildService.Client.SetTag
-- @kind Function
-- @expect TEXT_NOT_FILTERED
-- @baseline "WOLF"
-- Planted bug: a Knit method stores the guild tag in an attribute every client renders above heads, unfiltered.
local Knit = require(game:GetService("ReplicatedStorage").Packages.Knit)
local RateLimiter = require(game:GetService("ServerScriptService").RemoteGuard.RateLimiter)

local GuildService = Knit.CreateService({ Name = "GuildService", Client = {} })
local tagLimiter = RateLimiter.new(0.5, 2)

function GuildService.Client:SetTag(player, tag)
	if not tagLimiter:allow(player) then return false end
	if typeof(tag) ~= "string" or #tag < 2 or #tag > 6 then return false end
	player:SetAttribute("GuildTag", string.upper(tag))
	return true
end

return GuildService
