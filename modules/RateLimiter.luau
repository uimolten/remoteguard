--!strict
--[[
	RateLimiter (RemoteGuard security module)

	Put this ModuleScript in ServerScriptService.RemoteGuard.RateLimiter.
	A per-player token bucket. Each call to :allow(player) spends one token; tokens refill
	at `perSecond`, up to `burst`. Calls over the limit are dropped (allow returns false).
	It never kicks or bans: laggy players often send bursts, and a dropped request is enough.

	local RateLimiter = require(game:GetService("ServerScriptService").RemoteGuard.RateLimiter)
	local buyLimit = RateLimiter.new(2, 4) -- 2 calls per second, bursts of up to 4
	Remotes.BuyItem.OnServerEvent:Connect(function(player, itemId)
		if not buyLimit:allow(player) then return end
		...
	end)
]]

local Players = game:GetService("Players")

local RateLimiter = {}
RateLimiter.__index = RateLimiter

export type RateLimiter = typeof(setmetatable(
	{} :: { perSecond: number, burst: number, buckets: { [Player]: { tokens: number, last: number } } },
	RateLimiter
))

local limiters: { RateLimiter } = {}

function RateLimiter.new(perSecond: number, burst: number?): RateLimiter
	assert(perSecond > 0, "perSecond must be > 0")
	local self = setmetatable({
		perSecond = perSecond,
		burst = math.max(1, burst or math.ceil(perSecond)),
		buckets = {},
	}, RateLimiter)
	table.insert(limiters, self)
	return self
end

--- True if the player may act now (and spends a token). False means: drop this request.
function RateLimiter.allow(self: RateLimiter, player: Player): boolean
	local now = os.clock()
	local bucket = self.buckets[player]
	if not bucket then
		bucket = { tokens = self.burst, last = now }
		self.buckets[player] = bucket
	end
	bucket.tokens = math.min(self.burst, bucket.tokens + (now - bucket.last) * self.perSecond)
	bucket.last = now
	if bucket.tokens >= 1 then
		bucket.tokens -= 1
		return true
	end
	return false
end

--- Forget a player's bucket (done automatically when they leave).
function RateLimiter.reset(self: RateLimiter, player: Player)
	self.buckets[player] = nil
end

Players.PlayerRemoving:Connect(function(player)
	for _, limiter in limiters do
		limiter.buckets[player] = nil
	end
end)

return RateLimiter
