-- @remote AimAction
-- @kind Event
-- @baseline "snap", Vector3.new(0, 0, -1)
-- Safe: modelled on a real gallery game remote. Action whitelist, Vector3 type,
-- NaN check, unit-vector check, round phase check, 18 calls/sec budget.
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local ACTIONS = { snap = true, zoom = true }
local MAX_PER_SECOND = 18
local budget: { [Player]: { t: number, n: number } } = {}
local roundState = { phase = "Playing" }

local function allow(player: Player): boolean
	local now = os.clock()
	local b = budget[player]
	if not b or now - b.t >= 1 then
		budget[player] = { t = now, n = 1 }
		return true
	end
	b.n += 1
	return b.n <= MAX_PER_SECOND
end

Remotes.AimAction.OnServerEvent:Connect(function(player, action, direction)
	if not allow(player) then return end
	if roundState.phase ~= "Playing" then return end
	if typeof(action) ~= "string" or not ACTIONS[action] then return end
	if typeof(direction) ~= "Vector3" then return end
	if direction.Magnitude ~= direction.Magnitude then return end
	if math.abs(direction.Magnitude - 1) > 0.01 then return end
	player:SetAttribute("LastAim", direction)
end)
