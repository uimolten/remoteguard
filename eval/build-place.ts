/**
 * Builds the Luau bundle for the *dynamic* eval: every fixture remote is
 * installed in a Studio playtest (Server DataModel only, nothing is saved),
 * attacked from the client, and judged with check_run.
 *
 *   npm run eval:place            -> writes eval/place/*.luau + attacks.json
 *
 * Then, through the Roblox Studio MCP during a playtest:
 *   execute_luau Server 01_setup.server.luau
 *   execute_luau Server 02_probe.server.luau
 *   execute_luau Client 03_attacks_<n>.client.luau   (each batch)
 *   execute_luau Server 04_collect.server.luau       -> save as eval/place/results.json
 *   npm run eval:dynamic
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateAttacks, type AttackCase } from "../src/attacks/generate.js";
import { clientScript, serverProbeScript, type ClientAttack } from "../src/attacks/luau.js";
import { loadFixtures } from "./fixtures.js";

/** Fixtures that cannot run in a one-player playtest. */
export const DYNAMIC_SKIP: Record<string, string> = {
  "holdout-vulnerable/h02_kick_vote.luau": "kicks the target player; in a solo playtest the only target is the test client itself (needs 2-player tests, v2)",
};

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "place");
const BATCH_FIXTURES = 8;

export interface EvalAttack extends AttackCase {
  fixture: string;
  group: string;
  set: string;
  remote_path: string;
  remote_kind: string;
}

function splitArgs(s: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let cur = "";
  let q: string | null = null;
  for (const ch of s) {
    if (q) {
      cur += ch;
      if (ch === q) q = null;
      continue;
    }
    if (ch === '"' || ch === "'") q = ch;
    if ("({[".includes(ch)) depth++;
    if (")}]".includes(ch)) depth--;
    if (ch === "," && depth === 0) {
      args.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}

function setupScript(fixtures: { remote: string; kind: string; code: string; file: string }[]): string {
  const remotes = fixtures.map((f) => `\t{ ${JSON.stringify(f.remote)}, ${JSON.stringify(f.kind === "Function" ? "RemoteFunction" : "RemoteEvent")} },`).join("\n");
  const blocks = fixtures
    .map(
      (f) => `-- ===== ${f.file} =====
task.spawn(function()
	local ok, err = pcall(function()
${f.code.split("\n").map((l) => "\t\t" + l).join("\n")}
	end)
	if not ok then warn("[eval] ${f.file} failed to install: " .. tostring(err)) end
end)`,
    )
    .join("\n\n");
  return `--!nonstrict
-- RemoteGuard EVAL SETUP. Run with execute_luau datamodel_type="Server" during a playtest.
-- Installs every eval fixture remote + a test environment in the running playtest only.
local RunService = game:GetService("RunService")
assert(RunService:IsStudio() and RunService:IsRunning(), "run inside a Studio playtest")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerStorage = game:GetService("ServerStorage")
local ServerScriptService = game:GetService("ServerScriptService")

-- the place's own server scripts would add noise (speed resets, anti-teleport); pause them for this playtest
for _, s in ServerScriptService:GetDescendants() do
	if s:IsA("Script") then s.Enabled = false end
end

local folder = ReplicatedStorage:FindFirstChild("Remotes") or Instance.new("Folder")
folder.Name = "Remotes"
folder.Parent = ReplicatedStorage
for _, r in {
${remotes}
} do
	if not folder:FindFirstChild(r[1]) then
		local inst = Instance.new(r[2])
		inst.Name = r[1]
		inst.Parent = folder
	end
end

local items = ServerStorage:FindFirstChild("Items") or Instance.new("Folder")
items.Name = "Items"
items.Parent = ServerStorage
if not items:FindFirstChild("Sword") then
	local t = Instance.new("Tool")
	t.Name = "Sword"
	t.RequiresHandle = false
	t.Parent = items
end
local plots = workspace:FindFirstChild("Plots") or Instance.new("Folder")
plots.Name = "Plots"
plots.Parent = workspace

local function value(parent, class, name, v)
	local x = parent:FindFirstChild(name)
	if not x then
		x = Instance.new(class)
		x.Name = name
		x.Parent = parent
	end
	x.Value = v
	return x
end
local function folderOf(parent, name)
	local f = parent:FindFirstChild(name)
	if not f then
		f = Instance.new("Folder")
		f.Name = name
		f.Parent = parent
	end
	return f
end

-- known starting state for every attack
local function resetPlayer(player: Player, scope: string?)
	local ls = folderOf(player, "leaderstats")
	value(ls, "IntValue", "Coins", 100)
	value(ls, "IntValue", "Gems", 10)
	value(ls, "IntValue", "Level", 1)
	value(ls, "IntValue", "Cash", 100)
	value(ls, "IntValue", "Points", 0)
	for k in player:GetAttributes() do player:SetAttribute(k, nil) end
	player:SetAttribute("Bank", 50)
	local inv = folderOf(player, "Inventory")
	inv:ClearAllChildren()
	value(inv, "StringValue", "Gem", "Gem")
	local pets = folderOf(player, "Pets")
	pets:ClearAllChildren()
	value(pets, "StringValue", "Dog", "Dog")
	value(folderOf(player, "Materials"), "IntValue", "Wood", 0)
	local backpack = player:FindFirstChildOfClass("Backpack")
	if backpack then backpack:ClearAllChildren() end
	local char = player.Character
	local hum = char and char:FindFirstChildOfClass("Humanoid")
	local root = char and char:FindFirstChild("HumanoidRootPart")
	local broken = not hum or hum.Health <= 0 or not root or root.Position ~= root.Position or root.Position.Magnitude > 2000
	if scope == "remote" and broken then
		player:LoadCharacter()
		player.CharacterAdded:Wait()
		task.wait(0.3)
		return
	end
	if hum and hum.Health > 0 then
		hum.WalkSpeed = 16
		hum.Health = hum.MaxHealth
	end
	if scope == "remote" and root then
		root.AssemblyLinearVelocity = Vector3.zero
		root.CFrame = CFrame.new(0, 8, 0)
	end
end
for _, p in Players:GetPlayers() do resetPlayer(p, "remote") end

local hook = ServerStorage:FindFirstChild("__RemoteGuardReset") or Instance.new("BindableFunction")
hook.Name = "__RemoteGuardReset"
hook.Parent = ServerStorage
hook.OnInvoke = function(player, scope)
	resetPlayer(player, scope)
	return true
end

${blocks}

task.wait(1)
return "eval setup: ${fixtures.length} fixture remotes installed"
`;
}

const COLLECT = `-- RemoteGuard EVAL COLLECT (compact). Run with execute_luau datamodel_type="Server".
-- Attacks that changed nothing are sent as "id|sent|received" tokens; the rest as [id, sent, received, before, after].
-- Save the output as eval/place/results.json and run npm run eval:dynamic (metadata comes from attacks.json).
local HttpService = game:GetService("HttpService")
local v = game:GetService("ServerStorage"):FindFirstChild("__RemoteGuardResults")
if not v then return "{}" end
local data = HttpService:JSONDecode(v.Value)
local quiet, changed = {}, {}
for _, r in data.attacks do
	if next(r.before) == nil and next(r.after) == nil then
		table.insert(quiet, r.id .. "|" .. tostring(r.sent) .. "|" .. tostring(r.received))
	else
		table.insert(changed, { r.id, r.sent, r.received, r.before, r.after })
	end
end
return HttpService:JSONEncode({ quiet = table.concat(quiet, " "), changed = changed })
`;

export function build() {
  const fixtures = loadFixtures().filter((f) => !DYNAMIC_SKIP[f.file]);
  const all: EvalAttack[] = [];
  fixtures.forEach((f, i) => {
    const remote_path = `ReplicatedStorage.Remotes.${f.remote}`;
    const g = generateAttacks(f.remote, f.code, {
      remote_path,
      remote_kind: f.kind === "Function" ? "RemoteFunction" : "RemoteEvent",
      baseline_args: f.baseline ? splitArgs(f.baseline) : [],
      burst_count: 30,
    });
    const tag = `F${String(i + 1).padStart(2, "0")}`;
    for (const a of g.attacks) {
      all.push({ ...a, id: `${tag}.${a.id}`, fixture: f.file, group: f.group, set: f.set, remote_path, remote_kind: g.remote_kind });
    }
  });

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "01_setup.server.luau"), setupScript(fixtures));
  writeFileSync(
    join(out, "02_probe.server.luau"),
    serverProbeScript({ remotes: [...new Map(all.map((a) => [a.remote_path, { path: a.remote_path, kind: a.remote_kind }])).values()], watch: [] }),
  );
  const byFixture = [...new Set(all.map((a) => a.fixture))];
  const batches: string[] = [];
  for (let i = 0; i < byFixture.length; i += BATCH_FIXTURES) {
    const set = new Set(byFixture.slice(i, i + BATCH_FIXTURES));
    const attacks: ClientAttack[] = all.filter((a) => set.has(a.fixture));
    const name = `03_attacks_${batches.length + 1}.client.luau`;
    writeFileSync(join(out, name), clientScript({ attacks, settle: 1.0 }));
    batches.push(name);
  }
  writeFileSync(join(out, "04_collect.server.luau"), COLLECT);
  writeFileSync(join(out, "attacks.json"), JSON.stringify(all, null, 1));
  return { fixtures: fixtures.length, attacks: all.length, batches };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(build());
}
