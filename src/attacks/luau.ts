import type { AttackCase } from "./generate.js";

/** Name of the server-made "other player" stand-in. Solo playtests have no second player. */
export const DECOY = "__AuditVictim";
const MARKER = "__RemoteAuditMarker";
const RESULTS = "__RemoteAuditResults";
const STOP = "__RemoteAuditStop";

/** Luau string literal. */
export function lstr(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;
}

const GUARD = `local RunService = game:GetService("RunService")
assert(RunService:IsStudio(), "rbx-remote-audit: refusing to run outside a Roblox Studio playtest")
assert(RunService:IsRunning(), "rbx-remote-audit: start a playtest (start_stop_play) first")`;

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

export function serverProbeScript(o: { remotePath: string; remoteKind: string; watch: string[] }): string {
  return `--!nonstrict
-- rbx-remote-audit SERVER PROBE. Run with execute_luau datamodel_type="Server" during a playtest.
-- Creates a decoy "other player", a marker remote, and records state before/after each attack.
-- Everything it creates lives only in the playtest DataModel and disappears when the playtest stops.
${GUARD}
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerStorage = game:GetService("ServerStorage")
local HttpService = game:GetService("HttpService")

local REMOTE_PATH = ${lstr(o.remotePath)}
local REMOTE_KIND = ${lstr(o.remoteKind)}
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

local remote = resolveRemote(REMOTE_PATH)
assert(remote, "rbx-remote-audit: remote not found: " .. REMOTE_PATH)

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
	if myRoot then base = myRoot.CFrame * CFrame.new(6, 0, 0) end
	root.CFrame = base
	head.CFrame = base * CFrame.new(0, 1.5, 0)
	owned.CFrame = base * CFrame.new(0, -2, 4)
	m.Parent = workspace
	return m
end
local decoy = buildDecoy()

local function enc(v: any): any
	local t = typeof(v)
	if t == "number" then
		if v ~= v then return "NaN" end
		if v == math.huge then return "Infinity" end
		if v == -math.huge then return "-Infinity" end
		return v
	elseif t == "string" then
		if #v > 80 then return string.sub(v, 1, 80) .. "...(len " .. #v .. ")" end
		return v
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

local results = {}
local current = nil
local resultsValue = Instance.new("StringValue")
resultsValue.Name = "${RESULTS}"
resultsValue.Parent = ServerStorage

local function store()
	resultsValue.Value = HttpService:JSONEncode({
		version = 1,
		remote = REMOTE_PATH,
		remote_kind = REMOTE_KIND,
		attacks = results,
	})
end
store()

local marker = Instance.new("RemoteEvent")
marker.Name = "${MARKER}"
marker.Parent = ReplicatedStorage

if remote:IsA("RemoteEvent") or remote:IsA("UnreliableRemoteEvent") then
	table.insert(connections, (remote :: RemoteEvent).OnServerEvent:Connect(function(plr, ...)
		if not current or current.player ~= plr then return end
		current.received += 1
		if #current.samples < 3 then
			local n = select("#", ...)
			local args = { ... }
			local sample = { n = n }
			for i = 1, math.min(n, 6) do sample["arg" .. i] = enc(args[i]) end
			table.insert(current.samples, sample)
		end
	end))
end

table.insert(connections, marker.OnServerEvent:Connect(function(plr, op, id, meta)
	if typeof(op) ~= "string" or typeof(id) ~= "string" then return end
	if typeof(meta) ~= "table" then meta = {} end
	if op == "begin" then
		current = {
			id = id,
			player = plr,
			meta = meta,
			received = 0,
			samples = {},
			before = snapshot(plr),
			t = os.clock(),
		}
	elseif op == "end" and current and current.id == id then
		task.wait(0.1)
		local rec = current
		current = nil
		table.insert(results, {
			id = rec.id,
			category = rec.meta.category,
			expect = rec.meta.expect,
			description = rec.meta.description,
			targets = rec.meta.targets,
			param_index = rec.meta.param_index,
			sent = meta.sent,
			client_errors = meta.errors,
			returns = meta.returns,
			received = (REMOTE_KIND == "RemoteFunction") and meta.sent or rec.received,
			samples = rec.samples,
			before = rec.before,
			after = snapshot(plr),
		})
		store()
	end
end))

table.insert(connections, stop.Event:Connect(function()
	for _, c in connections do c:Disconnect() end
end))

local msg = string.format("rbx-remote-audit probe installed on %s (%s); decoy at %s", remote:GetFullName(), remote.ClassName, tostring(decoy:GetPivot().Position))
print(msg)
return msg
`;
}

export function clientScript(o: { remotePath: string; remoteKind: string; attacks: AttackCase[]; settle: number }): string {
  const isFn = o.remoteKind === "RemoteFunction";
  const rows = o.attacks
    .map((a) => {
      const meta = `{ category = ${lstr(a.category)}, expect = ${lstr(a.expect)}, description = ${lstr(a.description)}, targets = ${lstr(a.targets)}, param_index = ${a.param_index} }`;
      return `\t{ id = ${lstr(a.id)}, count = ${a.count}, n = ${a.args.length}, meta = ${meta}, args = function() return ${a.args.length ? a.args.join(", ") : "nil"} end },`;
    })
    .join("\n");
  return `--!nonstrict
-- rbx-remote-audit CLIENT ATTACKS. Run with execute_luau datamodel_type="Client" during a playtest,
-- after the server probe. Studio playtests only: never run this against a live game.
${GUARD}
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local LocalPlayer = Players.LocalPlayer

local REMOTE_PATH = ${lstr(o.remotePath)}
local IS_FUNCTION = ${isFn ? "true" : "false"}
local SETTLE = ${o.settle}

${RESOLVER}

local marker = ReplicatedStorage:WaitForChild("${MARKER}", 10)
assert(marker, "rbx-remote-audit: server probe not installed (run server_probe_luau first)")
local remote = resolveRemote(REMOTE_PATH)
assert(remote, "rbx-remote-audit: remote not found on client: " .. REMOTE_PATH)
workspace:WaitForChild("${DECOY}", 5)

local ATTACKS = {
${rows}
}

local fired = 0
local t0 = os.clock()
for _, a in ATTACKS do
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
	task.wait(SETTLE)
	marker:FireServer("end", a.id, { sent = sent, errors = errors, returns = returns })
	task.wait(0.05)
end
local msg = string.format("rbx-remote-audit: ran %d attacks (%d calls) against %s in %.1fs. Now run collect_luau on the Server.", #ATTACKS, fired, remote:GetFullName(), os.clock() - t0)
print(msg)
return msg
`;
}

export function collectScript(): string {
  return `-- rbx-remote-audit COLLECT. Run with execute_luau datamodel_type="Server". Returns the results JSON.
local v = game:GetService("ServerStorage"):FindFirstChild("${RESULTS}")
local json = v and v.Value or '{"attacks":[]}'
print(json)
return json
`;
}

export function cleanupScript(): string {
  return `-- rbx-remote-audit CLEANUP. Run with execute_luau datamodel_type="Server" (stopping the playtest also discards everything).
local ServerStorage = game:GetService("ServerStorage")
local stop = ServerStorage:FindFirstChild("${STOP}")
if stop then stop:Fire() stop:Destroy() end
for _, inst in { workspace:FindFirstChild("${DECOY}"), game:GetService("ReplicatedStorage"):FindFirstChild("${MARKER}"), ServerStorage:FindFirstChild("${RESULTS}") } do
	if inst then inst:Destroy() end
end
return "rbx-remote-audit: probe removed"
`;
}

/** Luau that lists every remote and the server scripts that handle remotes. Read-only; works in edit mode too. */
export function discoveryScript(): string {
  return `-- rbx-remote-audit DISCOVERY. Read-only. Run with execute_luau (edit mode or datamodel_type="Server").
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
