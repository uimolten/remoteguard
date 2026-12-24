--!nonstrict
--[[
	RemoteGuard exploit lab (server side).

	Open this place in Roblox Studio and press Play (F5). It plants vulnerable remotes next to fixed ones, attacks both
	from the client the way an exploiter would, and prints a summary in the Output window after about two minutes.

	Studio playtests only: it refuses to run anywhere else. It saves nothing and uses no DataStores.
]]
local RunService = game:GetService("RunService")
if not (RunService:IsStudio() and RunService:IsRunning()) then
	return
end

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")
local RemoteValidator = require(ServerScriptService.RemoteGuard.RemoteValidator)
local RateLimiter = require(ServerScriptService.RemoteGuard.RateLimiter)
local SafeText = require(ServerScriptService.RemoteGuard.SafeText)
local MovementGuard = require(ServerScriptService.RemoteGuard.MovementGuard)

local folder = Instance.new("Folder")
folder.Name = "LabRemotes"

local function remote(name: string, class: string?): any
	local r = Instance.new(class or "RemoteEvent")
	r.Name = name
	r.Parent = folder
	return r
end

-- the server tells the client which attack to run; the client answers when it has finished
local control = remote("Control")
local finished = Instance.new("BindableEvent")
control.OnServerEvent:Connect(function(_, id, note)
	finished:Fire(id, note)
end)

local results: { string } = {}
local function report(status: string, name: string, detail: string)
	local line = string.format("%-8s %s: %s", status, name, detail)
	table.insert(results, line)
	print("[lab] " .. line)
end

local function runClient(player: Player, id: string, ...: any): string?
	local done, note = false, nil
	local c = finished.Event:Connect(function(got, n)
		if got == id then
			done, note = true, n
		end
	end)
	control:FireClient(player, id, ...)
	local deadline = os.clock() + 15
	while not done and os.clock() < deadline do
		task.wait(0.05)
	end
	c:Disconnect()
	if not done then
		return "the client did not answer"
	end
	return note
end

local function resetStats(player: Player)
	local old = player:FindFirstChild("leaderstats")
	if old then
		old:Destroy()
	end
	local ls = Instance.new("Folder")
	ls.Name = "leaderstats"
	for name, v in { Coins = 100, Wins = 0, Strength = 1 } do
		local n = Instance.new("NumberValue")
		n.Name = name
		n.Value = v
		n.Parent = ls
	end
	ls.Parent = player
	for k in player:GetAttributes() do
		player:SetAttribute(k, nil)
	end
	return ls :: any
end

local function show(n: any): string
	if typeof(n) == "number" then
		return if n ~= n then "NaN" elseif n % 1 == 0 and math.abs(n) < 1e9 then string.format("%d", n) else string.format("%.4g", n)
	end
	return tostring(n)
end

---------------------------------------------------------------- planted remotes: Bad_* is exploitable, Good_* is fixed

-- 1. price sent by the client
remote("Bad_BuyPrice").OnServerEvent:Connect(function(player, price)
	local coins = player.leaderstats.Coins
	if coins.Value >= price then
		coins.Value -= price
	end
end)
do
	local limiter = RateLimiter.new(2, 4)
	local PRICES = { Sword = 50 }
	remote("Good_BuyPrice").OnServerEvent:Connect(function(player, itemId)
		if not limiter:allow(player) then return end
		if not RemoteValidator.oneOf(itemId, PRICES) then return end
		local coins = player.leaderstats.Coins
		if coins.Value < PRICES[itemId] then return end
		coins.Value -= PRICES[itemId]
	end)
end

-- 2. NaN slips past a range check written the usual way
remote("Bad_Nan").OnServerEvent:Connect(function(player, amount)
	if typeof(amount) ~= "number" then return end
	if amount < 1 or amount > 100 then return end
	player.leaderstats.Coins.Value += amount
end)
remote("Good_Nan").OnServerEvent:Connect(function(player, amount)
	if not RemoteValidator.number(amount, 1, 100, true) then return end
	player.leaderstats.Coins.Value += amount
end)

-- 3. checked, then waits, then paid (CHECK_THEN_WAIT)
remote("Bad_Race").OnServerEvent:Connect(function(player)
	local coins = player.leaderstats.Coins
	if coins.Value < 100 then return end
	task.wait(0.5)
	coins.Value -= 100
	player:SetAttribute("Items", (player:GetAttribute("Items") or 0) + 1)
end)
remote("Good_Race").OnServerEvent:Connect(function(player)
	task.wait(0.5)
	local coins = player.leaderstats.Coins
	if coins.Value < 100 then return end
	coins.Value -= 100
	player:SetAttribute("Items", (player:GetAttribute("Items") or 0) + 1)
end)

-- 4. one-time reward whose flag is set after a wait
do
	local bad, good = {}, {}
	remote("Bad_Claim").OnServerEvent:Connect(function(player)
		if bad[player] then return end
		task.wait(0.4)
		player.leaderstats.Coins.Value += 50
		bad[player] = true
	end)
	remote("Good_Claim").OnServerEvent:Connect(function(player)
		if good[player] then return end
		good[player] = true
		task.wait(0.4)
		player.leaderstats.Coins.Value += 50
	end)
end

-- 5. the client names the stat (CLIENT_CHOSEN_MEMBER)
remote("Bad_Stat").OnServerEvent:Connect(function(player, stat)
	if typeof(stat) ~= "string" then return end
	local v = player.leaderstats:FindFirstChild(stat)
	if v then
		v.Value += 1
	end
end)
do
	local ALLOWED = { Strength = true }
	remote("Good_Stat").OnServerEvent:Connect(function(player, stat)
		if typeof(stat) ~= "string" or not ALLOWED[stat] then return end
		player.leaderstats[stat].Value += 1
	end)
end

-- 6. spam
remote("Bad_Spam").OnServerEvent:Connect(function(player)
	player.leaderstats.Coins.Value += 1
end)
do
	local limiter = RateLimiter.new(5, 5)
	remote("Good_Spam").OnServerEvent:Connect(function(player)
		if not limiter:allow(player) then return end
		player.leaderstats.Coins.Value += 1
	end)
end

-- 7. attack from across the map
local dummy = Instance.new("Model")
dummy.Name = "LabDummy"
do
	local root = Instance.new("Part")
	root.Name = "HumanoidRootPart"
	root.Size = Vector3.new(2, 2, 1)
	root.Anchored = true
	root.CFrame = CFrame.new(150, 3, 0)
	root.Parent = dummy
	local hum = Instance.new("Humanoid")
	hum.RequiresNeck = false
	hum.Parent = dummy
	dummy.PrimaryPart = root
	dummy.Parent = workspace
end
local dummyHumanoid = dummy:FindFirstChildOfClass("Humanoid") :: Humanoid
remote("Bad_Hit").OnServerEvent:Connect(function(_, target)
	local hum = typeof(target) == "Instance" and target:FindFirstChildOfClass("Humanoid")
	if hum then
		hum:TakeDamage(20)
	end
end)
remote("Good_Hit").OnServerEvent:Connect(function(player, target)
	if not RemoteValidator.canTarget(target, player, 12) then return end
	target:FindFirstChildOfClass("Humanoid"):TakeDamage(20)
end)

-- 8. sword whose damage trusts Touched (TOOL_TOUCH_DAMAGE)
local touchHits = 0
local function makeSword(): Tool
	local tool = Instance.new("Tool")
	tool.Name = "LabSword"
	local handle = Instance.new("Part")
	handle.Name = "Handle"
	handle.Size = Vector3.new(1, 1, 4)
	handle.CanCollide = false
	handle.Massless = true
	handle.Parent = tool
	handle.Touched:Connect(function(hit)
		if hit:IsDescendantOf(dummy) then
			touchHits += 1
		end
	end)
	return tool
end

-- 9. prompt far away
local promptPart = Instance.new("Part")
promptPart.Name = "LabPrompt"
promptPart.Anchored = true
promptPart.Position = Vector3.new(-150, 3, 0)
local prompt = Instance.new("ProximityPrompt")
prompt.HoldDuration = 1
prompt.MaxActivationDistance = 10
prompt.RequiresLineOfSight = false
prompt.Parent = promptPart
promptPart.Parent = workspace
local promptEvents = { PromptButtonHoldBegan = 0, PromptButtonHoldEnded = 0, Triggered = 0 }
for name in promptEvents do
	(prompt :: any)[name]:Connect(function()
		promptEvents[name] += 1
	end)
end

-- 10. a client that never answers
local ask = remote("Ask", "RemoteFunction")

-- a wall for the noclip test
local wall = Instance.new("Part")
wall.Name = "LabWall"
wall.Anchored = true
wall.Size = Vector3.new(60, 30, 2)
wall.Position = Vector3.new(0, 15, 40)
wall.Parent = workspace

-- a pillar to walk around
local pillar = Instance.new("Part")
pillar.Name = "LabPillar"
pillar.Anchored = true
pillar.Size = Vector3.new(3, 30, 3)
pillar.Position = Vector3.new(20, 15, 0)
pillar.Parent = workspace

folder.Parent = ReplicatedStorage

---------------------------------------------------------------- the run

local function pair(player: Player, id: string, title: string, args: { any }?, measure: (any) -> (boolean, string), wait: number?)
	for _, side in { "Bad", "Good" } do
		local ls = resetStats(player)
		local note = runClient(player, id, side .. "_" .. id, table.unpack(args or {}))
		task.wait(wait or 0.5)
		local exploited, detail = measure(ls)
		if note then
			report("ERROR", title, side .. ": " .. note)
		elseif side == "Bad" then
			report(if exploited then "EXPLOIT" else "NO-HIT", title, "vulnerable version, " .. detail)
		else
			report(if exploited then "FAIL" else "BLOCKED", title, "fixed version, " .. detail)
		end
	end
end

local function rootOf(player: Player): BasePart?
	local char = player.Character
	return char and char:FindFirstChild("HumanoidRootPart") :: BasePart?
end

local function goHome(player: Player)
	player:LoadCharacter()
	local char = player.Character or player.CharacterAdded:Wait()
	char:WaitForChild("HumanoidRootPart", 10)
	task.wait(1.5)
end

local function guarded(name: string, fn: () -> ())
	local ok, err = pcall(fn)
	if not ok then
		report("ERROR", name, tostring(err))
	end
end

local function run(player: Player)
	print("[lab] RemoteGuard lab started. Leave the game alone for about two minutes.")
	goHome(player)
	if runClient(player, "ready") then
		report("ERROR", "setup", "the lab client did not start")
		return
	end

	guarded("client-sent price", function()
		pair(player, "BuyPrice", "client-sent price", nil, function(ls)
			return ls.Coins.Value > 100, "coins 100 -> " .. show(ls.Coins.Value)
		end)
	end)
	guarded("NaN", function()
		pair(player, "Nan", "NaN past a range check", nil, function(ls)
			return ls.Coins.Value ~= ls.Coins.Value, "coins 100 -> " .. show(ls.Coins.Value)
		end)
	end)
	guarded("check then wait", function()
		pair(player, "Race", "check, wait, then pay (10 calls at once, money for 1)", nil, function(ls)
			local items = player:GetAttribute("Items") or 0
			return items > 1, string.format("got %d item(s), coins 100 -> %s", items, show(ls.Coins.Value))
		end, 1.5)
	end)
	guarded("late flag", function()
		pair(player, "Claim", "one-time reward with a late flag (10 calls at once)", nil, function(ls)
			return ls.Coins.Value > 150, "coins 100 -> " .. show(ls.Coins.Value)
		end, 1.5)
	end)
	guarded("client-chosen stat", function()
		pair(player, "Stat", "client-chosen stat name", nil, function(ls)
			return ls.Wins.Value > 0, "wins 0 -> " .. show(ls.Wins.Value)
		end)
	end)
	guarded("spam", function()
		pair(player, "Spam", "100 calls in one frame", nil, function(ls)
			return ls.Coins.Value > 110, "coins 100 -> " .. show(ls.Coins.Value)
		end, 1)
	end)
	guarded("reach", function()
		dummyHumanoid.Health = 100
		pair(player, "Hit", "hit a target 150 studs away", { dummy }, function()
			local hp = dummyHumanoid.Health
			dummyHumanoid.Health = 100
			return hp < 100, "target health 100 -> " .. show(hp)
		end)
	end)

	guarded("setup", function()
		local root = rootOf(player) :: BasePart
		local params = RaycastParams.new()
		params.FilterDescendantsInstances = { player.Character :: Instance }
		local floor = workspace:Raycast(root.Position, Vector3.new(0, -100, 0), params)
		local hum = (player.Character :: Model):FindFirstChildOfClass("Humanoid") :: Humanoid
		report("SETUP", "character", string.format("%s, hip height %.1f, stands %.1f studs above %s", hum.RigType.Name, hum.HipHeight, if floor then floor.Distance else -1, if floor then floor.Instance.Name else "nothing"))
	end)

	-- each far test has a near one: if the near one does nothing either, the far one proves nothing
	guarded("sword Touched", function()
		local home = dummy:GetPivot()
		for _, where in { "6 studs away (control)", "150 studs away" } do
			local root = rootOf(player) :: BasePart
			dummy:PivotTo(if where == "150 studs away" then home else CFrame.new(root.Position + Vector3.new(6, 0, 0)))
			touchHits = 0
			local sword = makeSword()
			sword.Parent = player:WaitForChild("Backpack")
			local note = runClient(player, "Sword", dummy)
			task.wait(0.5)
			report("OBSERVED", "Touched on a held tool, handle made huge by the client", string.format("target %s: %d touch(es) reached the server%s", where, touchHits, if note then " (" .. note .. ")" else ""))
			sword:Destroy()
			goHome(player)
		end
		dummy:PivotTo(home)
	end)

	guarded("prompt", function()
		local far = promptPart.Position
		for _, where in { "5 studs away (control)", "150 studs away" } do
			local root = rootOf(player) :: BasePart
			promptPart.Position = if where == "150 studs away" then far else root.Position + Vector3.new(5, 0, 0)
			for name in promptEvents do
				promptEvents[name] = 0
			end
			task.wait(1)
			local note = runClient(player, "Prompt", prompt)
			task.wait(0.5)
			report("OBSERVED", "ProximityPrompt (hold time 1 s, held 0.1 s by the client)", string.format(
				"%s: server saw HoldBegan %d, HoldEnded %d, Triggered %d%s", where,
				promptEvents.PromptButtonHoldBegan, promptEvents.PromptButtonHoldEnded, promptEvents.Triggered, if note then " (" .. note .. ")" else ""
			))
		end
	end)

	guarded("WalkSpeed", function()
		local hum = player.Character and player.Character:FindFirstChildOfClass("Humanoid") :: Humanoid
		local note = runClient(player, "WalkSpeed")
		task.wait(0.5)
		report("OBSERVED", "client sets WalkSpeed to 100", "server still reads " .. show(hum.WalkSpeed) .. (if note then " (" .. note .. ")" else ""))
		goHome(player)
	end)

	guarded("InvokeClient", function()
		local answered = false
		task.spawn(function()
			pcall(function()
				ask:InvokeClient(player)
			end)
			answered = true
		end)
		task.wait(5)
		report("OBSERVED", "InvokeClient to a client that never answers", if answered then "returned within 5 s" else "that thread was still waiting after 5 s; the rest of the server kept running")
	end)

	guarded("SafeText", function()
		local shown = SafeText.forBroadcast("Rex", player, 20)
		report(if shown then "PASS" else "NO-DATA", "SafeText with the real TextService", "\"Rex\" -> " .. tostring(shown) .. (if shown then "" else " (nil means Roblox did not filter it; unpublished places can do this)"))
		local long = SafeText.forBroadcast(string.rep("a", 500), player, 20)
		report(if long == nil then "PASS" else "FAIL", "SafeText refuses long text", tostring(long))
	end)

	-- MovementGuard: honest play first (must not be set back), then cheats (must be)
	guarded("MovementGuard", function()
		do
			local note = runClient(player, "Noclip")
			task.wait(1)
			local root = rootOf(player)
			local z = if root then root.Position.Z else 0
			report(if note then "ERROR" elseif z > 41 then "EXPLOIT" else "NO-HIT", "client walks through a wall, MovementGuard off", string.format("wall at Z 39 to 41, ended at Z %.1f%s", z, if note then " (" .. note .. ")" else ""))
			goHome(player)
		end
		local flags: { string } = {}
		MovementGuard.start({
			onFlag = function(_, reason, detail)
				table.insert(flags, reason .. " (" .. detail .. ")")
			end,
		})
		task.wait(0.6)
		local function step(id: string, title: string, shouldFlag: boolean, limit: (Vector3) -> boolean)
			table.clear(flags)
			local note = runClient(player, id)
			task.wait(1)
			local root = rootOf(player)
			local pos = if root then root.Position else Vector3.zero
			local ok = (#flags > 0) == shouldFlag and (not shouldFlag or limit(pos))
			report(if note then "ERROR" elseif ok then "PASS" else "FAIL", "MovementGuard: " .. title, string.format("%d setback(s)%s, ended at %d, %d, %d%s", #flags, if #flags > 0 then " first: " .. flags[1] else "", pos.X, pos.Y, pos.Z, if note then " (" .. note .. ")" else ""))
			MovementGuard.allowTeleport(player, 2.5)
			goHome(player)
			task.wait(1)
		end
		local anywhere = function() return true end
		step("Walk", "walking and jumping for 6 s", false, anywhere)
		step("Teleport", "client teleports 200 studs", true, function(p) return p.Magnitude < 100 end)
		step("Fly", "client rises 150 studs in 1 s", true, function(p) return p.Y < 60 end)
		step("Push", "pushing against a wall and sliding along it", false, anywhere)
		step("Pillar", "walking tightly around a pillar twice", false, anywhere)
		step("Noclip", "client walks through a wall", true, function(p) return p.Z < 41 end)
		step("SlowNoclip", "client walks through a wall and waits inside it", true, function(p) return p.Z < 41 end)
		step("SpeedHack", "client runs at WalkSpeed 100 for 2 s", true, function(p) return p.Magnitude < 150 end)
	end)

	print("\n========== RemoteGuard lab results: copy from here ==========")
	print("lab 2, " .. #results .. " lines\n" .. table.concat(results, "\n"))
	print("========== copy to here ==========")
end

local started = false
local function onPlayer(player: Player)
	if started then
		return
	end
	started = true
	run(player)
end
Players.PlayerAdded:Connect(onPlayer)
for _, p in Players:GetPlayers() do
	task.spawn(onPlayer, p)
end
