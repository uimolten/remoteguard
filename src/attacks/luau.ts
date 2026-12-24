import type { AttackCase } from "./generate.js";

/** Name of the server-made "other player" stand-in. Solo playtests have no second player. */
export const DECOY = "__RemoteGuardVictim";
const MARKER = "__RemoteGuardMarker";
const RESULTS = "__RemoteGuardResults";
const STOP = "__RemoteGuardStop";

/** Luau string literal. */
export function lstr(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;
}

const GUARD = `local RunService = game:GetService("RunService")
assert(RunService:IsStudio(), "RemoteGuard: refusing to run outside a Roblox Studio playtest")
assert(RunService:IsRunning(), "RemoteGuard: start a playtest (start_stop_play) first")`;

const RESOLVER = `local function resolveRemote(path: string): Instance?
	local parts = string.split(path, ".")
	local root: Instance? = nil
	local okService, service = pcall(function()
		if parts[1] == "workspace" or parts[1] == "Workspace" then return workspace end
		return game:GetService(parts[1])
	end)
	if okService and service then
		root = service
		for i = 2, #parts do
			root = root and root:FindFirstChild(parts[i])
		end
		if root and (root:IsA("RemoteEvent") or root:IsA("RemoteFunction") or root:IsA("UnreliableRemoteEvent")) then
			return root
		end
	end
	local leaf = parts[#parts]
	for _, container in { game:GetService("ReplicatedStorage"), workspace, game:GetService("ReplicatedFirst") } do
		for _, d in container:GetDescendants() do
			if d.Name == leaf and (d:IsA("RemoteEvent") or d:IsA("RemoteFunction") or d:IsA("UnreliableRemoteEvent")) then
				return d
			end
		end
	end
	return nil
end`;

export interface ProbeRemote {
  path: string;
  kind: string;
}

export function serverProbeScript(o: { remotes: ProbeRemote[]; watch: string[] }): string {
  return `--!nonstrict
-- RemoteGuard SERVER PROBE. Run with execute_luau datamodel_type="Server" during a playtest.
-- Creates a decoy "other player", a marker remote, and records state before/after each attack.
-- Everything it creates lives only in the playtest DataModel and disappears when the playtest stops.
${GUARD}
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerStorage = game:GetService("ServerStorage")
local HttpService = game:GetService("HttpService")

local REMOTES = { ${o.remotes.map((r) => `{ path = ${lstr(r.path)}, kind = ${lstr(r.kind)} }`).join(", ")} }
local WATCH = { ${o.watch.map(lstr).join(", ")} }

${RESOLVER}

-- stop a previous probe, if any
local oldStop = ServerStorage:FindFirstChild("${STOP}")
if oldStop then oldStop:Fire() oldStop:Destroy() end
for _, name in { "${MARKER}" } do
	local old = ReplicatedStorage:FindFirstChild(name)
	if old then old:Destroy() end
end
local oldResults = ServerStorage:FindFirstChild("${RESULTS}")
if oldResults then oldResults:Destroy() end

local resolved = {}
for _, r in REMOTES do
	local inst = resolveRemote(r.path)
	assert(inst, "RemoteGuard: remote not found: " .. r.path)
	resolved[r.path] = inst
end

local connections = {}
local stop = Instance.new("BindableEvent")
stop.Name = "${STOP}"
stop.Parent = ServerStorage

-- decoy "other player": a character-like model with a Humanoid, an owned part and currency
local function buildDecoy(): Model
	local existing = workspace:FindFirstChild("${DECOY}")
	if existing then existing:Destroy() end
	local m = Instance.new("Model")
	m.Name = "${DECOY}"
	local root = Instance.new("Part")
	root.Name = "HumanoidRootPart"
	root.Size = Vector3.new(2, 2, 1)
	root.Anchored = true
	root.Parent = m
	local head = Instance.new("Part")
	head.Name = "Head"
	head.Size = Vector3.new(2, 1, 1)
	head.Anchored = true
	head.Parent = m
	local hum = Instance.new("Humanoid")
	hum.RequiresNeck = false
	hum.BreakJointsOnDeath = false
	hum.Parent = m
	local owned = Instance.new("Part")
	owned.Name = "OwnedPart"
	owned.Size = Vector3.new(4, 1, 4)
	owned.Anchored = true
	owned:SetAttribute("OwnerUserId", -1)
	owned:SetAttribute("Owner", "OtherPlayer")
	owned.Parent = m
	local ls = Instance.new("Folder")
	ls.Name = "leaderstats"
	ls.Parent = m
	local coins = Instance.new("IntValue")
	coins.Name = "Coins"
	coins.Value = 500
	coins.Parent = ls
	m:SetAttribute("OwnerUserId", -1)
	m.PrimaryPart = root
	local base = CFrame.new(0, 3, 0)
	local p = Players:GetPlayers()[1]
	local myRoot = p and p.Character and p.Character:FindFirstChild("HumanoidRootPart")
	if myRoot and myRoot.Position == myRoot.Position and myRoot.Position.Magnitude < 2000 then
		base = myRoot.CFrame * CFrame.new(6, 0, 0)
	end
	root.CFrame = base
	head.CFrame = base * CFrame.new(0, 1.5, 0)
	owned.CFrame = base * CFrame.new(0, -2, 4)
	m.Parent = workspace
	return m
end
local decoy = buildDecoy()

-- rebuild the decoy if an earlier attack damaged it, so every attack starts clean
local function ensureDecoy()
	local ok = decoy.Parent == workspace
	local hum = decoy:FindFirstChildOfClass("Humanoid")
	local owned = decoy:FindFirstChild("OwnedPart")
	local ls = decoy:FindFirstChild("leaderstats")
	local coins = ls and ls:FindFirstChild("Coins")
	if not (ok and hum and hum.Health == 100 and owned and owned.Parent == decoy and coins and coins.Value == 500 and owned:GetAttribute("OwnerUserId") == -1 and decoy.Name == "${DECOY}" and owned.Name == "OwnedPart") then
		decoy = buildDecoy()
	end
end

local function enc(v: any): any
	local t = typeof(v)
	if t == "number" then
		if v ~= v then return "NaN" end
		if v == math.huge then return "Infinity" end
		if v == -math.huge then return "-Infinity" end
		return v
	elseif t == "string" then
		local out = v
		if #out > 80 then out = string.sub(out, 1, 80) .. "...(len " .. #v .. ")" end
		-- JSONEncode rejects invalid UTF-8 and control bytes: escape them
		if utf8.len(out) == nil or string.find(out, "%c") then
			out = string.gsub(out, "[%c\\128-\\255]", function(c) return string.format("\\\\x%02X", string.byte(c)) end)
		end
		return out
	elseif t == "boolean" or v == nil then
		return v
	elseif t == "Vector3" then
		if v ~= v then return "Vector3(NaN)" end
		return string.format("Vector3(%.1f,%.1f,%.1f)", v.X, v.Y, v.Z)
	elseif t == "CFrame" then
		local p = v.Position
		if p ~= p then return "CFrame(NaN)" end
		return string.format("CFrame(%.1f,%.1f,%.1f)", p.X, p.Y, p.Z)
	elseif t == "Instance" then
		return "Instance:" .. v:GetFullName()
	elseif t == "table" then
		local n = 0
		for _ in v do n += 1 end
		return "table(" .. n .. " keys)"
	end
	return t .. ":" .. tostring(v)
end

local function addValues(out, prefix: string, inst: Instance, depth: number)
	for k, v in inst:GetAttributes() do
		out[prefix .. "@" .. k] = enc(v)
	end
	if depth <= 0 then return end
	local count = 0
	for _, c in inst:GetChildren() do
		count += 1
		if c:IsA("ValueBase") then
			out[prefix .. "." .. c.Name] = enc((c :: any).Value)
		elseif c:IsA("Folder") or c:IsA("Configuration") then
			addValues(out, prefix .. "." .. c.Name, c, depth - 1)
		end
	end
	out[prefix .. "#children"] = count
end

local function snapshot(player: Player)
	local out = {}
	addValues(out, "player", player, 3)
	local backpack = player:FindFirstChildOfClass("Backpack")
	if backpack then
		local names = {}
		for _, t in backpack:GetChildren() do table.insert(names, t.Name) end
		table.sort(names)
		out["player.Backpack"] = table.concat(names, ",")
	end
	local char = player.Character
	if char then
		addValues(out, "character", char, 0)
		local hum = char:FindFirstChildOfClass("Humanoid")
		if hum then
			out["character.Humanoid.Health"] = enc(hum.Health)
			out["character.Humanoid.MaxHealth"] = enc(hum.MaxHealth)
			out["character.Humanoid.WalkSpeed"] = enc(hum.WalkSpeed)
			out["character.Humanoid.JumpPower"] = enc(hum.JumpPower)
		end
		local root = char:FindFirstChild("HumanoidRootPart")
		if root then
			local pos = root.Position
			if pos ~= pos then
				out["character.Position"] = "NaN"
			else
				out["character.Position"] = string.format("%d,%d,%d", math.round(pos.X / 4) * 4, math.round(pos.Y / 4) * 4, math.round(pos.Z / 4) * 4)
			end
		end
	end
	-- the decoy stands in for "another player"
	out["victim.exists"] = decoy.Parent ~= nil
	addValues(out, "victim", decoy, 2)
	local vh = decoy:FindFirstChildOfClass("Humanoid")
	out["victim.Humanoid.Health"] = vh and enc(vh.Health) or "missing"
	local owned = decoy:FindFirstChild("OwnedPart")
	out["victim.OwnedPart.exists"] = owned ~= nil and owned.Parent ~= nil
	if owned then
		addValues(out, "victim.OwnedPart", owned, 0)
		out["victim.OwnedPart.Name"] = owned.Name
	end
	-- core containers an exploit could destroy or reparent
	out["core.ReplicatedStorage#children"] = #ReplicatedStorage:GetChildren()
	out["core.Workspace#children"] = #workspace:GetChildren()
	for _, path in WATCH do
		local inst: Instance? = game
		for _, part in string.split(path, ".") do
			if inst == game and (part == "workspace" or part == "Workspace") then
				inst = workspace
			elseif inst == game then
				local ok, s = pcall(function() return game:GetService(part) end)
				inst = ok and s or game:FindFirstChild(part)
			else
				inst = inst and inst:FindFirstChild(part)
			end
		end
		out["watch:" .. path .. ".exists"] = inst ~= nil
		if inst then addValues(out, "watch:" .. path, inst, 3) end
	end
	return out
end

local function diff(before, after)
	local b, a = {}, {}
	for k, v in before do
		local nv = after[k]
		if nv ~= v then
			b[k] = v
			a[k] = if nv == nil then "<absent>" else nv
		end
	end
	for k, v in after do
		if before[k] == nil then
			b[k] = "<absent>"
			a[k] = v
		end
	end
	return b, a
end

local results = {}
local current = nil
local resultsValue = Instance.new("StringValue")
resultsValue.Name = "${RESULTS}"
resultsValue.Parent = ServerStorage

local function store()
	local ok, json = pcall(HttpService.JSONEncode, HttpService, {
		version = 2,
		remote = REMOTES[1] and REMOTES[1].path or "",
		remotes = REMOTES,
		attacks = results,
	})
	if ok then
		resultsValue.Value = json
	else
		warn("RemoteGuard: could not encode results: " .. tostring(json))
	end
end
store()

local marker = Instance.new("RemoteEvent")
marker.Name = "${MARKER}"
marker.Parent = ReplicatedStorage

for path, remote in resolved do
	if remote:IsA("RemoteEvent") or remote:IsA("UnreliableRemoteEvent") then
		table.insert(connections, (remote :: RemoteEvent).OnServerEvent:Connect(function(plr, ...)
			if not current or current.player ~= plr or current.remote ~= path then return end
			current.received += 1
			if #current.samples < 2 then
				local n = select("#", ...)
				local args = { ... }
				local sample = { n = n }
				for i = 1, math.min(n, 6) do sample["arg" .. i] = enc(args[i]) end
				table.insert(current.samples, sample)
			end
		end))
	end
end

-- optional: a test place can provide ServerStorage.__RemoteGuardReset (BindableFunction(player, "attack" | "remote"))
-- to restore the player's state before each attack and between remotes
local resetHook = ServerStorage:FindFirstChild("__RemoteGuardReset")

table.insert(connections, marker.OnServerEvent:Connect(function(plr, op, id, meta)
	if typeof(op) ~= "string" or typeof(id) ~= "string" then return end
	if typeof(meta) ~= "table" then meta = {} end
	if op == "reset" then
		if resetHook and resetHook:IsA("BindableFunction") then
			pcall(function() resetHook:Invoke(plr, "remote") end)
		end
		decoy = buildDecoy()
	elseif op == "begin" then
		if resetHook and resetHook:IsA("BindableFunction") then
			pcall(function() resetHook:Invoke(plr, "attack") end)
		end
		ensureDecoy()
		current = {
			id = id,
			remote = meta.remote,
			player = plr,
			meta = meta,
			received = 0,
			samples = {},
			before = snapshot(plr),
			t = os.clock(),
		}
	elseif op == "end" and current and current.id == id then
		-- Snapshot at once, without yielding: the client already waited SETTLE seconds, and a
		-- client's remote events arrive in order, so every attack call has been handled. Yielding
		-- here would let the next "begin" (and its reset hook) run first and erase the changes.
		local rec = current
		current = nil
		local afterSnap = snapshot(plr)
		local isFunction = resolved[rec.remote] and resolved[rec.remote]:IsA("RemoteFunction")
		local before, after = diff(rec.before, afterSnap)
		table.insert(results, {
			id = rec.id,
			remote = rec.remote,
			category = rec.meta.category,
			expect = rec.meta.expect,
			description = rec.meta.description,
			targets = rec.meta.targets,
			param_index = rec.meta.param_index,
			sent = meta.sent,
			client_errors = meta.errors,
			returns = meta.returns,
			received = if isFunction then meta.sent else rec.received,
			samples = rec.samples,
			before = before,
			after = after,
		})
		store()
	end
end))

table.insert(connections, stop.Event:Connect(function()
	for _, c in connections do c:Disconnect() end
end))

local names = {}
for _, remote in resolved do table.insert(names, remote:GetFullName()) end
local msg = string.format("RemoteGuard probe installed on %d remote(s): %s", #names, table.concat(names, ", "))
print(msg)
return msg
`;
}

export type ClientAttack = AttackCase & { remote_path: string; remote_kind: string };

export function clientScript(o: { attacks: ClientAttack[]; settle: number }): string {
  const paths = [...new Set(o.attacks.map((a) => a.remote_path))];
  // compact positional rows: { id, remote index, isFunction, count, argc, category, expect, targets, param index, args, settle }
  // (descriptions stay on the TypeScript side; check_run merges them back by id)
  const rows = o.attacks
    .map((a) => {
      const fn = a.remote_kind === "RemoteFunction" ? "true" : "false";
      return `\t{ ${lstr(a.id)}, ${paths.indexOf(a.remote_path) + 1}, ${fn}, ${a.count}, ${a.args.length}, ${lstr(a.category)}, ${lstr(a.expect)}, ${lstr(a.targets)}, ${a.param_index}, function() return ${a.args.length ? a.args.join(", ") : "nil"} end, ${a.settle ?? "SETTLE"} },`;
    })
    .join("\n");
  return `--!nonstrict
-- RemoteGuard CLIENT ATTACKS. Run with execute_luau datamodel_type="Client" during a playtest,
-- after the server probe. Studio playtests only: never run this against a live game.
${GUARD}
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local LocalPlayer = Players.LocalPlayer

local REMOTE_PATHS = { ${paths.map(lstr).join(", ")} }
local SETTLE = ${o.settle}

${RESOLVER}

local marker = ReplicatedStorage:WaitForChild("${MARKER}", 10)
assert(marker, "RemoteGuard: server probe not installed (run server_probe_luau first)")
local remotes = {}
for _, path in REMOTE_PATHS do
	remotes[path] = resolveRemote(path)
	assert(remotes[path], "RemoteGuard: remote not found on client: " .. path)
end
workspace:WaitForChild("${DECOY}", 5)

local ROWS = {
${rows}
}
local ATTACKS = {}
for _, r in ROWS do
	table.insert(ATTACKS, {
		id = r[1], remote = REMOTE_PATHS[r[2]], fn = r[3], count = r[4], n = r[5], args = r[10], settle = r[11],
		meta = { remote = REMOTE_PATHS[r[2]], category = r[6], expect = r[7], targets = r[8], param_index = r[9] },
	})
end

local fired = 0
local t0 = os.clock()
local lastRemote = nil
for _, a in ATTACKS do
	local remote = remotes[a.remote]
	local IS_FUNCTION = a.fn
	if lastRemote and lastRemote ~= a.remote then
		marker:FireServer("reset", a.id, {})
		task.wait(1)
	end
	lastRemote = a.remote
	marker:FireServer("begin", a.id, a.meta)
	task.wait(0.1)
	local okBuild, packed = pcall(function() return table.pack(a.args()) end)
	local sent, errors, returns = 0, {}, {}
	if not okBuild then
		table.insert(errors, "could not build args: " .. tostring(packed))
	else
		local pending = 0
		for _ = 1, a.count do
			if IS_FUNCTION then
				pending += 1
				task.spawn(function()
					local ok, r = pcall(function()
						return (remote :: RemoteFunction):InvokeServer(table.unpack(packed, 1, a.n))
					end)
					if #returns < 3 then
						table.insert(returns, (ok and "ok:" or "error:") .. string.sub(tostring(r), 1, 120))
					end
					pending -= 1
				end)
				sent += 1
			else
				local ok, e = pcall(function()
					(remote :: RemoteEvent):FireServer(table.unpack(packed, 1, a.n))
				end)
				if ok then sent += 1 elseif #errors < 3 then table.insert(errors, string.sub(tostring(e), 1, 160)) end
			end
		end
		local deadline = os.clock() + 2
		while IS_FUNCTION and pending > 0 and os.clock() < deadline do task.wait(0.05) end
	end
	fired += sent
	task.wait(a.settle)
	marker:FireServer("end", a.id, { sent = sent, errors = errors, returns = returns })
	task.wait(0.05)
end
local msg = string.format("RemoteGuard: ran %d attacks (%d calls) against %d remote(s) in %.1fs. Now run collect_luau on the Server.", #ATTACKS, fired, #REMOTE_PATHS, os.clock() - t0)
print(msg)
return msg
`;
}

export function collectScript(): string {
  return `-- RemoteGuard COLLECT. Run with execute_luau datamodel_type="Server". Returns the results JSON.
${GUARD}
local v = game:GetService("ServerStorage"):FindFirstChild("${RESULTS}")
local json = v and v.Value or '{"attacks":[]}'
print(json)
return json
`;
}

export function cleanupScript(): string {
  return `-- RemoteGuard CLEANUP. Run with execute_luau datamodel_type="Server" (stopping the playtest also discards everything).
${GUARD}
local ServerStorage = game:GetService("ServerStorage")
local stop = ServerStorage:FindFirstChild("${STOP}")
if stop then stop:Fire() stop:Destroy() end
for _, inst in { workspace:FindFirstChild("${DECOY}"), game:GetService("ReplicatedStorage"):FindFirstChild("${MARKER}"), ServerStorage:FindFirstChild("${RESULTS}") } do
	if inst then inst:Destroy() end
end
return "RemoteGuard: probe removed"
`;
}

/** Luau that lists every remote and the server scripts that handle remotes. Read-only; works in edit mode too. */
export function discoveryScript(): string {
  return `-- RemoteGuard DISCOVERY. Read-only. Run with execute_luau (edit mode or datamodel_type="Server").
assert(game:GetService("RunService"):IsStudio(), "RemoteGuard: refusing to run outside Roblox Studio")
local HttpService = game:GetService("HttpService")
local remotes, handlers = {}, {}
for _, d in game:GetDescendants() do
	local ok, isRemote = pcall(function()
		return d:IsA("RemoteEvent") or d:IsA("RemoteFunction") or d:IsA("UnreliableRemoteEvent")
	end)
	if ok and isRemote then
		table.insert(remotes, { path = d:GetFullName(), class = d.ClassName })
	end
	local okScript, isScript = pcall(function() return d:IsA("Script") or d:IsA("ModuleScript") end)
	if okScript and isScript then
		local okSrc, src = pcall(function() return (d :: any).Source end)
		if okSrc and typeof(src) == "string" and (string.find(src, "OnServerEvent", 1, true) or string.find(src, "OnServerInvoke", 1, true)) then
			table.insert(handlers, { script = d:GetFullName(), class = d.ClassName, lines = #string.split(src, "\\n") })
		end
	end
end
local json = HttpService:JSONEncode({ remotes = remotes, handler_scripts = handlers })
print(json)
return json
`;
}

/**
 * Read-only Luau that lists every script in the place (path, class, size, how deep it sits inside a Model),
 * optionally with source, in pages. Feed the JSON to scan_backdoors / scan_exposure / audit_datastore.
 */
export function inventoryScript(o: { include_source: boolean; offset: number; limit: number; max_source_chars: number }): string {
  return `-- RemoteGuard SCRIPT INVENTORY. Read-only. Run with execute_luau (edit mode is fine).
assert(game:GetService("RunService"):IsStudio(), "RemoteGuard: refusing to run outside Roblox Studio")
local HttpService = game:GetService("HttpService")
local INCLUDE_SOURCE, OFFSET, LIMIT, MAX_CHARS = ${o.include_source}, ${o.offset}, ${o.limit}, ${o.max_source_chars}
local SERVICES = { "Workspace", "ReplicatedStorage", "ReplicatedFirst", "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack", "StarterPlayer", "Lighting", "SoundService", "Teams", "Chat", "TextChatService" }
local all = {}
for _, name in SERVICES do
	local okSvc, svc = pcall(function() return game:GetService(name) end)
	if okSvc and svc then
		for _, d in svc:GetDescendants() do
			local ok, isScript = pcall(function() return d:IsA("LuaSourceContainer") end)
			if ok and isScript then table.insert(all, d) end
		end
	end
end
table.sort(all, function(a, b) return a:GetFullName() < b:GetFullName() end)
local out = {}
for i = OFFSET + 1, math.min(#all, OFFSET + LIMIT) do
	local d = all[i]
	local depth, models, node = 0, 0, d.Parent
	while node and node ~= game do
		depth += 1
		if node:IsA("Model") or node:IsA("Tool") or node:IsA("Accessory") then models += 1 end
		node = node.Parent
	end
	local okSrc, src = pcall(function() return (d :: any).Source end)
	src = (okSrc and typeof(src) == "string") and src or ""
	local okRc, rc = pcall(function() return (d :: any).RunContext and (d :: any).RunContext.Name end)
	local entry = { path = d:GetFullName(), class = d.ClassName, run_context = okRc and rc or nil, depth = depth, inside_models = models, chars = #src, enabled = not (d :: any).Disabled }
	if INCLUDE_SOURCE then entry.source = string.sub(src, 1, MAX_CHARS) end
	table.insert(out, entry)
end
local json = HttpService:JSONEncode({ total = #all, offset = OFFSET, count = #out, scripts = out })
print(json)
return json
`;
}
