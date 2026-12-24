--!strict
--[[
	MovementGuard (RemoteGuard security module)

	Put this ModuleScript in ServerScriptService.RemoteGuard.MovementGuard and start it once from a
	server Script:

		local MovementGuard = require(game:GetService("ServerScriptService").RemoteGuard.MovementGuard)
		MovementGuard.start({
			onFlag = function(player, reason, detail) print(player.Name, reason, detail) end, -- optional logging
		})

	Players own their character's physics, so exploiters can fly, speed up, teleport and noclip through
	walls, and the server just accepts the new position. Client-side anti-cheat doesn't help: exploiters
	delete it. MovementGuard checks every character on the server a few times a second:

	- speed / teleport: horizontal distance moved vs. the server's WalkSpeed (client WalkSpeed changes
	  don't replicate, so the server value is the real one), plus slack for lag
	- flying up: upward distance vs. a generous rise limit (falling is never flagged)
	- noclip: a line from the last good position to the new one. If it goes into an anchored, collidable
	  part and out the other side, the character went through a wall. While the character is inside a
	  part, the last position outside it is kept, so walking through slowly is caught too. Parts the character's collision group may pass
	  (e.g. a VIP door made non-collidable for a "VIP" group on the server) are allowed.

	When a check fails it puts the character back at its last good position. It never kicks or bans:
	lag spikes and physics glitches look like cheating, and a setback costs an honest player a second.

	Before you move a player on the server (teleport pads, respawn at checkpoint), call
	MovementGuard.allowTeleport(player) so the jump isn't treated as cheating. Seated players
	(vehicles) are skipped.

	Not caught: staying inside a wall without coming out. Walls made of Terrain have not been tested.

	It is a deterrent, not a guarantee: tune the numbers for your game and test in a playtest.
]]

local MovementGuard = {}

export type Config = {
	interval: number?, -- seconds between checks (default 0.25)
	speedMultiplier: number?, -- allowed speed = WalkSpeed * this (default 1.5)
	slack: number?, -- extra studs allowed per check for lag (default 6)
	maxRiseSpeed: number?, -- studs/second upward (default 70; jumping is ~50)
	noclip: boolean?, -- check for walking through walls (default true)
	minWallThickness: number?, -- ignore parts thinner than this (default 0.4)
	onFlag: ((player: Player, reason: string, detail: string) -> ())?,
}

type State = { safe: CFrame, last: Vector3, outside: Vector3, time: number, graceUntil: number }

local config = {
	interval = 0.25,
	speedMultiplier = 1.5,
	slack = 6,
	maxRiseSpeed = 70,
	noclip = true,
	minWallThickness = 0.4,
	onFlag = nil :: ((Player, string, string) -> ())?,
}
local states: { [Player]: State } = {}

local function rootOf(player: Player): (BasePart?, Humanoid?)
	local character = player.Character
	if not character then
		return nil, nil
	end
	local root = character:FindFirstChild("HumanoidRootPart") :: BasePart?
	local humanoid = character:FindFirstChildOfClass("Humanoid") :: Humanoid?
	return root, humanoid
end

local function canPass(root: BasePart, part: BasePart): boolean
	if not part.CanCollide or not part.Anchored then
		return true
	end
	if part.Size and math.min(part.Size.X, part.Size.Y, part.Size.Z) < config.minWallThickness then
		return true
	end
	local ok, collidable = pcall(function()
		return game:GetService("PhysicsService"):CollisionGroupsAreCollidable(part.CollisionGroup, root.CollisionGroup)
	end)
	return ok and collidable == false
end

local MAX_PARTS = 8 -- parts looked at on one straight line

--- Looks at every solid part between two positions. Returns the first one the line goes in and out of,
--- and whether `to` is still inside one (a ray that starts inside a part does not hit it).
local function crossed(player: Player, root: BasePart, from: Vector3, to: Vector3): (BasePart?, boolean)
	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Exclude
	local ignore: { Instance } = { player.Character :: Instance }
	local inside = false
	for _ = 1, MAX_PARTS do
		params.FilterDescendantsInstances = ignore
		local entry = workspace:Raycast(from, to - from, params)
		if not entry then
			break
		end
		local hit = entry.Instance
		if hit:IsA("BasePart") and not canPass(root, hit) then
			local only = RaycastParams.new()
			only.FilterType = Enum.RaycastFilterType.Include
			only.FilterDescendantsInstances = { hit }
			local exit = workspace:Raycast(to, from - to, only)
			if not exit then
				inside = true
			elseif (exit.Position - entry.Position).Magnitude >= config.minWallThickness then
				return hit, false
			end
			-- anything thinner is a clipped corner
		end
		table.insert(ignore, hit)
	end
	return nil, inside
end

local function reset(player: Player, root: BasePart, now: number)
	states[player] = { safe = root.CFrame, last = root.Position, outside = root.Position, time = now, graceUntil = 0 }
end

--- Run one check for one player. `start` calls this for everyone; it is public for tests.
--- Returns the reason when the player was set back, else nil.
function MovementGuard.step(player: Player, now: number): string?
	local root, humanoid = rootOf(player)
	if not root or not humanoid then
		states[player] = nil
		return nil
	end
	local state = states[player]
	if not state or humanoid.Health <= 0 or humanoid.Sit then
		reset(player, root, now)
		return nil
	end
	if now < state.graceUntil then
		-- a server teleport is in progress: accept wherever the character is now
		state.safe, state.last, state.outside, state.time = root.CFrame, root.Position, root.Position, now
		return nil
	end
	local dt = now - state.time
	if dt <= 0 then
		return nil
	end
	local pos = root.Position
	local delta = pos - state.last
	local horizontal = math.sqrt(delta.X * delta.X + delta.Z * delta.Z)
	local allowedH = humanoid.WalkSpeed * config.speedMultiplier * dt + config.slack
	local allowedUp = config.maxRiseSpeed * dt + config.slack

	local reason: string?, detail = nil, ""
	local inside = false
	if horizontal > allowedH then
		reason = "speed"
		detail = string.format("moved %.1f studs in %.2fs (limit %.1f)", horizontal, dt, allowedH)
	elseif delta.Y > allowedUp then
		reason = "fly"
		detail = string.format("rose %.1f studs in %.2fs (limit %.1f)", delta.Y, dt, allowedUp)
	elseif config.noclip then
		local wall
		wall, inside = crossed(player, root, state.outside, pos)
		if wall then
			reason = "noclip"
			detail = "went through " .. wall:GetFullName()
		end
	end

	if reason then
		root.CFrame = state.safe
		root.AssemblyLinearVelocity = Vector3.zero
		state.last = state.safe.Position
		state.outside = state.safe.Position
		state.time = now
		if config.onFlag then
			task.spawn(config.onFlag, player, reason, detail)
		end
		return reason
	end
	state.last = pos
	state.time = now
	if not inside then
		state.safe = root.CFrame
		state.outside = pos
	end
	return nil
end

--- Call before moving a player on the server, so the jump isn't flagged.
function MovementGuard.allowTeleport(player: Player, seconds: number?)
	local state = states[player]
	if state then
		state.graceUntil = os.clock() + (seconds or 1)
	end
end

local started = false

--- Start checking every player. Call once, from a server Script.
function MovementGuard.start(options: Config?)
	if started then
		return
	end
	started = true
	for k, v in (options or {}) :: { [string]: any } do
		(config :: any)[k] = v
	end
	local Players = game:GetService("Players")
	local RunService = game:GetService("RunService")
	local function watch(player: Player)
		player.CharacterAdded:Connect(function()
			states[player] = nil -- respawn: start fresh
		end)
	end
	for _, p in Players:GetPlayers() do
		watch(p)
	end
	Players.PlayerAdded:Connect(watch)
	Players.PlayerRemoving:Connect(function(p)
		states[p] = nil
	end)
	local acc = 0
	RunService.Heartbeat:Connect(function(dt)
		acc += dt
		if acc < config.interval then
			return
		end
		acc = 0
		local now = os.clock()
		for _, p in Players:GetPlayers() do
			MovementGuard.step(p, now)
		end
	end)
end

--- Change settings after start (e.g. per game mode).
function MovementGuard.configure(options: Config)
	for k, v in options :: { [string]: any } do
		(config :: any)[k] = v
	end
end

return MovementGuard
