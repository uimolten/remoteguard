-- Minimal Roblox mocks so the RemoteGuard modules run in the standalone Luau CLI.
-- Only what the modules and the eval's attack payloads touch is mocked.

local realTypeof = typeof
typeof = function(v)
	local mt = getmetatable(v)
	if type(mt) == "table" and rawget(mt, "__type") then
		return rawget(mt, "__type")
	end
	return realTypeof(v)
end

-- Vector3
local Vector3Meta = { __type = "Vector3" }
Vector3 = {}
function Vector3.new(x, y, z)
	local v = { X = x or 0, Y = y or 0, Z = z or 0 }
	v.Magnitude = math.sqrt(v.X * v.X + v.Y * v.Y + v.Z * v.Z)
	return setmetatable(v, Vector3Meta)
end
Vector3Meta.__index = function(v, k)
	if k == "Unit" then
		return Vector3.new(v.X / v.Magnitude, v.Y / v.Magnitude, v.Z / v.Magnitude)
	end
	return nil
end
Vector3Meta.__sub = function(a, b) return Vector3.new(a.X - b.X, a.Y - b.Y, a.Z - b.Z) end
Vector3Meta.__add = function(a, b) return Vector3.new(a.X + b.X, a.Y + b.Y, a.Z + b.Z) end
Vector3Meta.__eq = function(a, b) return a.X == b.X and a.Y == b.Y and a.Z == b.Z end
Vector3.zero = Vector3.new(0, 0, 0)

-- CFrame
local CFrameMeta = { __type = "CFrame" }
CFrame = {}
function CFrame.new(x, y, z)
	return setmetatable({ Position = Vector3.new(x, y, z) }, CFrameMeta)
end

-- Instances
local InstanceMeta = { __type = "Instance" }
InstanceMeta.__index = function(self, k)
	local method = rawget(InstanceMeta, k)
	if method ~= nil then return method end
	return rawget(self, "_children")[k]
end
function InstanceMeta:IsA(class)
	return self.ClassName == class or (class == "BasePart" and self.ClassName == "Part") or class == "Instance"
end
function InstanceMeta:GetAttribute(name)
	return self._attributes[name]
end
function InstanceMeta:SetAttribute(name, value)
	self._attributes[name] = value
end
function InstanceMeta:FindFirstChild(name)
	return self._children[name]
end
function InstanceMeta:FindFirstChildOfClass(class)
	for _, c in self._children do
		if c.ClassName == class then return c end
	end
	return nil
end
function InstanceMeta:FindFirstAncestorOfClass(class)
	local node = rawget(self, "Parent")
	while node do
		if node.ClassName == class then return node end
		node = rawget(node, "Parent")
	end
	return nil
end
function InstanceMeta:GetPivot()
	return CFrame.new(self.Position.X, self.Position.Y, self.Position.Z)
end
function InstanceMeta:Connect(fn)
	table.insert(self._listeners, fn)
end
function InstanceMeta:GetService(name)
	return self._children[name]
end
function InstanceMeta:BindToClose(fn)
	self._closing = fn
end

function newInstance(class, name, parent, props)
	local inst = setmetatable({ ClassName = class, Name = name, _attributes = {}, _children = {}, _listeners = {} }, InstanceMeta)
	for k, v in props or {} do inst[k] = v end
	if parent then
		inst.Parent = parent
		parent._children[name] = inst
	end
	return inst
end

game = newInstance("DataModel", "Game")
workspace = newInstance("Workspace", "Workspace", game)
local Players = newInstance("Players", "Players", game)
Players.PlayerRemoving = newInstance("RBXScriptSignal", "PlayerRemoving")
newInstance("ReplicatedStorage", "ReplicatedStorage", game)
newInstance("DataStoreService", "DataStoreService", game)

-- the attacker and their character
attacker = newInstance("Player", "Attacker", Players, { UserId = 1 })
local character = newInstance("Model", "Attacker", workspace)
newInstance("Part", "HumanoidRootPart", character, { Position = Vector3.new(0, 5, 0) })
attacker.Character = character
Players.LocalPlayer = attacker

-- the decoy "other player" the eval's attacks point at
local decoy = newInstance("Model", "__RemoteGuardVictim", workspace, { Position = Vector3.new(500, 5, 0) })
decoy:SetAttribute("OwnerUserId", 2)
local owned = newInstance("Part", "OwnedPart", decoy, { Position = Vector3.new(500, 5, 0) })
owned:SetAttribute("OwnerUserId", 2)
newInstance("Humanoid", "Humanoid", decoy)
local stats = newInstance("Folder", "leaderstats", decoy)
newInstance("IntValue", "Coins", stats)

-- an NPC within reach
local npc = newInstance("Model", "Zombie", workspace, { Position = Vector3.new(6, 5, 0) })
newInstance("Humanoid", "Humanoid", npc)
npcArm = newInstance("Part", "Arm", npc, { Position = Vector3.new(6, 5, 0) })
newInstance("Humanoid", "Humanoid", character)

-- a part the attacker really owns, next to them
myPart = newInstance("Part", "MyPart", workspace, { Position = Vector3.new(3, 5, 0) })
myPart:SetAttribute("OwnerUserId", 1)

-- controllable clock, instant waits
local clockNow = 1000
local realOs = os
os = setmetatable({ clock = function() return clockNow end }, { __index = realOs })
function advanceClock(seconds) clockNow += seconds end
task = { wait = function() end, spawn = function(fn, ...) fn(...) end }

-- a DataStore that fails the first `failures` calls
function mockStore(failures)
	local store = { data = {}, calls = {}, failures = failures or 0 }
	function store:UpdateAsync(key, transform)
		table.insert(self.calls, "UpdateAsync")
		if self.failures > 0 then
			self.failures -= 1
			error("DataStore request was throttled")
		end
		local new = transform(self.data[key])
		if new ~= nil then self.data[key] = new end
		return new
	end
	function store:SetAsync(key, value)
		table.insert(self.calls, "SetAsync")
		self.data[key] = value
	end
	function store:GetAsync(key)
		table.insert(self.calls, "GetAsync")
		return self.data[key]
	end
	return store
end
local DataStoreService = game:GetService("DataStoreService")
currentStore = mockStore(0)
function DataStoreService:GetDataStore()
	return currentStore
end

warn = function() end

-- TextService: "badword" is filtered to hashes; set textServiceDown = true to make it fail
textServiceDown = false
local TextService = newInstance("TextService", "TextService", game)
TextService.calls = 0
function TextService:FilterStringAsync(text, userId)
	self.calls += 1
	if textServiceDown then error("TextService is unavailable") end
	assert(typeof(userId) == "number", "userId must be a number")
	local filtered = string.gsub(text, "badword", "#######")
	return {
		GetNonChatStringForBroadcastAsync = function() return filtered end,
		GetNonChatStringForUserAsync = function(_, toUserId) assert(typeof(toUserId) == "number") return filtered end,
	}
end

-- Raycasts against axis-aligned walls along X: walls = { { part = <Part>, minX = 10, maxX = 11 } }
walls = {} -- like Roblox, a ray that starts inside a wall does not hit it
Enum = { RaycastFilterType = { Exclude = "Exclude", Include = "Include" } }
RaycastParams = { new = function() return {} end }
function InstanceMeta:Raycast(origin, direction, params)
	local x0, x1 = origin.X, origin.X + direction.X
	local best, bestT = nil, math.huge
	for _, w in walls do
		local listed = params ~= nil and table.find(params.FilterDescendantsInstances or {}, w.part) ~= nil
		if listed ~= (params ~= nil and params.FilterType == "Include") then continue end
		local face = if direction.X >= 0 then w.minX else w.maxX
		if direction.X ~= 0 and (face - x0) / direction.X >= 0 and (face - x0) / direction.X <= 1 then
			local t = (face - x0) / direction.X
			if t < bestT then best, bestT = w, t end
		end
	end
	if not best then return nil end
	return { Instance = best.part, Position = origin + Vector3.new(direction.X * bestT, direction.Y * bestT, direction.Z * bestT) }
end
function InstanceMeta:GetFullName() return self.Name end
-- PhysicsService: the "VIP" group may pass "VIPDoor"
local PhysicsService = newInstance("PhysicsService", "PhysicsService", game)
function PhysicsService:CollisionGroupsAreCollidable(a, b)
	if (a == "VIPDoor" and b == "VIP") or (a == "VIP" and b == "VIPDoor") then return false end
	return true
end

local failures = 0
local passes = 0
function check(name, cond)
	if cond then
		passes += 1
	else
		failures += 1
		print("FAIL " .. name)
	end
end
function finish()
	print(string.format("RESULT %d passed %d failed", passes, failures))
end
