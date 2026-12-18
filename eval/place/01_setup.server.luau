--!nonstrict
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
	{ "BuyItem", "RemoteEvent" },
	{ "AddCoins", "RemoteEvent" },
	{ "DealDamage", "RemoteEvent" },
	{ "DeleteBlock", "RemoteEvent" },
	{ "Withdraw", "RemoteEvent" },
	{ "ClickReward", "RemoteEvent" },
	{ "SetSpeed", "RemoteEvent" },
	{ "Teleport", "RemoteEvent" },
	{ "EquipTool", "RemoteEvent" },
	{ "SetSignText", "RemoteEvent" },
	{ "ClaimPlot", "RemoteEvent" },
	{ "SellItems", "RemoteEvent" },
	{ "AdminRun", "RemoteEvent" },
	{ "Upgrade", "RemoteEvent" },
	{ "GetReward", "RemoteFunction" },
	{ "Donate", "RemoteEvent" },
	{ "BuyGems", "RemoteEvent" },
	{ "BuyItemSafe", "RemoteEvent" },
	{ "AimAction", "RemoteEvent" },
	{ "MeleeHit", "RemoteEvent" },
	{ "DonateSafe", "RemoteEvent" },
	{ "PlaceBlock", "RemoteEvent" },
	{ "SetSetting", "RemoteEvent" },
	{ "GetProfile", "RemoteFunction" },
	{ "ClaimPlotSafe", "RemoteEvent" },
	{ "SellPet", "RemoteEvent" },
	{ "SpawnMinions", "RemoteEvent" },
	{ "Craft", "RemoteFunction" },
	{ "SaveSettings", "RemoteEvent" },
	{ "OpenChest", "RemoteEvent" },
	{ "Emote", "RemoteEvent" },
	{ "BuyUpgrade", "RemoteFunction" },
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

-- ===== vulnerable/v01_buy_client_price.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote BuyItem
		-- @kind Event
		-- @expect TRUSTED_CLIENT_VALUE, MISSING_TYPE_CHECK, NO_RATE_LIMIT
		-- @baseline "Sword", 50
		-- Planted bug: the client sends the price.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local ServerStorage = game:GetService("ServerStorage")
		
		Remotes.BuyItem.OnServerEvent:Connect(function(player, itemName, price)
			local coins = player.leaderstats.Coins
			if coins.Value >= price then
				coins.Value = coins.Value - price
				local tool = ServerStorage.Items:FindFirstChild(itemName)
				if tool then
					tool:Clone().Parent = player.Backpack
				end
			end
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v01_buy_client_price.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v02_add_coins_amount.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote AddCoins
		-- @kind Event
		-- @expect TRUSTED_CLIENT_VALUE
		-- @baseline 5
		-- Planted bug: type-checked, but the client picks the reward.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local lastCollect = {}
		
		Remotes.AddCoins.OnServerEvent:Connect(function(player, amount)
			if typeof(amount) ~= "number" then return end
			local now = os.clock()
			if lastCollect[player] and now - lastCollect[player] < 0.5 then return end
			lastCollect[player] = now
			player.leaderstats.Coins.Value += amount
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v02_add_coins_amount.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v03_damage_target.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote DealDamage
		-- @kind Event
		-- @expect CLIENT_INSTANCE_TRUST, TRUSTED_CLIENT_VALUE
		-- @baseline workspace.__RemoteGuardVictim, 10
		-- Planted bug: client chooses the victim and the damage.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		
		Remotes.DealDamage.OnServerEvent:Connect(function(player, target, damage)
			local humanoid = target:FindFirstChildOfClass("Humanoid")
			if humanoid then
				humanoid:TakeDamage(damage)
			end
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v03_damage_target.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v04_delete_block.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote DeleteBlock
		-- @kind Event
		-- @expect CLIENT_INSTANCE_TRUST
		-- @baseline workspace.__RemoteGuardVictim.OwnedPart
		-- Planted bug: checks the class but not who owns the block.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local last = {}
		
		Remotes.DeleteBlock.OnServerEvent:Connect(function(player, block)
			if typeof(block) ~= "Instance" or not block:IsA("BasePart") then return end
			local now = os.clock()
			if last[player] and now - last[player] < 0.1 then return end
			last[player] = now
			block:Destroy()
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v04_delete_block.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v05_withdraw_negative.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote Withdraw
		-- @kind Event
		-- @expect TRUSTED_CLIENT_VALUE
		-- @baseline 10
		-- Planted bug: upper bound only, so negative withdrawals mint money.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local cooldown = {}
		
		Remotes.Withdraw.OnServerEvent:Connect(function(player, amount)
			if typeof(amount) ~= "number" then return end
			if cooldown[player] and os.clock() - cooldown[player] < 0.25 then return end
			cooldown[player] = os.clock()
			local bank = player:GetAttribute("Bank") or 0
			if amount > bank then return end
			player:SetAttribute("Bank", bank - amount)
			player.leaderstats.Coins.Value += amount
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v05_withdraw_negative.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v06_click_reward_spam.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote ClickReward
		-- @kind Event
		-- @expect NO_RATE_LIMIT
		-- @baseline
		-- Planted bug: no arguments, but nothing stops an auto-clicker firing 1000x/sec.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		
		Remotes.ClickReward.OnServerEvent:Connect(function(player)
			local stats = player:FindFirstChild("leaderstats")
			if stats then
				stats.Coins.Value += 1
			end
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v06_click_reward_spam.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v07_set_walkspeed.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote SetSpeed
		-- @kind Event
		-- @expect MISSING_NUMERIC_VALIDATION, MISSING_TYPE_CHECK
		-- @baseline 20
		-- Planted bug: client sets its own WalkSpeed with no bounds.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		
		Remotes.SetSpeed.OnServerEvent:Connect(function(player, speed)
			local character = player.Character
			if not character then return end
			local humanoid = character:FindFirstChildOfClass("Humanoid")
			humanoid.WalkSpeed = speed
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v07_set_walkspeed.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v08_teleport_cframe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote Teleport
		-- @kind Event
		-- @expect MISSING_TYPE_CHECK, MISSING_NUMERIC_VALIDATION
		-- @baseline CFrame.new(0, 10, 0)
		-- Planted bug: client picks any CFrame, including NaN.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		
		Remotes.Teleport.OnServerEvent:Connect(function(player, cf)
			local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
			if root then
				root.CFrame = cf
			end
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v08_teleport_cframe.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v09_equip_any_tool.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote EquipTool
		-- @kind Event
		-- @expect CLIENT_INSTANCE_TRUST
		-- @baseline workspace.__RemoteGuardVictim.OwnedPart
		-- Planted bug: clones whatever instance the client points at (admin tools included).
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local last = {}
		
		Remotes.EquipTool.OnServerEvent:Connect(function(player, tool)
			if last[player] and os.clock() - last[player] < 1 then return end
			last[player] = os.clock()
			if tool and tool:IsA("Tool") then
				tool:Clone().Parent = player.Backpack
			end
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v09_equip_any_tool.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v10_sign_text.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote SetSignText
		-- @kind Event
		-- @expect CLIENT_INSTANCE_TRUST, UNBOUNDED_STRING
		-- @baseline workspace.__RemoteGuardVictim.OwnedPart, "hello"
		-- Planted bug: edits any sign, unfiltered, unbounded text.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local last = {}
		
		Remotes.SetSignText.OnServerEvent:Connect(function(player, sign, text)
			if last[player] and os.clock() - last[player] < 1 then return end
			last[player] = os.clock()
			sign:SetAttribute("Text", text)
			sign.Name = text
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v10_sign_text.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v11_claim_plot.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote ClaimPlot
		-- @kind Event
		-- @expect CLIENT_INSTANCE_TRUST, NO_STATE_CHECK
		-- @baseline workspace.__RemoteGuardVictim.OwnedPart
		-- Planted bug: steals plots that are already owned.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local last = {}
		
		Remotes.ClaimPlot.OnServerEvent:Connect(function(player, plot)
			if last[player] and os.clock() - last[player] < 1 then return end
			last[player] = os.clock()
			plot:SetAttribute("OwnerUserId", player.UserId)
			player.leaderstats.Coins.Value += 25
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v11_claim_plot.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v12_sell_items_table.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote SellItems
		-- @kind Event
		-- @expect UNBOUNDED_TABLE, MISSING_TYPE_CHECK
		-- @baseline {"Gem"}
		-- Planted bug: duplicate names in one call sell one item many times.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local SELL_PRICES = { Gem = 50, Ore = 10 }
		local last = {}
		
		Remotes.SellItems.OnServerEvent:Connect(function(player, items)
			if last[player] and os.clock() - last[player] < 0.5 then return end
			last[player] = os.clock()
			local inventory = player:FindFirstChild("Inventory")
			for _, itemName in items do
				local price = SELL_PRICES[itemName]
				if price then
					player.leaderstats.Coins.Value += price
					local item = inventory:FindFirstChild(itemName)
					if item then item:Destroy() end
				end
			end
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v12_sell_items_table.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v13_admin_loadstring.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote AdminRun
		-- @kind Event
		-- @expect CODE_EXECUTION
		-- @baseline "print('hi')"
		-- Planted bug: the "admin check" is a name compare, and code runs from the client.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local ADMINS = { Builderman = true }
		
		Remotes.AdminRun.OnServerEvent:Connect(function(player, source)
			if not ADMINS[player.Name] then return end
			local fn = loadstring(source)
			if fn then fn() end
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v13_admin_loadstring.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v14_upgrade_no_balance.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote Upgrade
		-- @kind Event
		-- @expect MISSING_AFFORDABILITY_CHECK, NO_RATE_LIMIT
		-- @baseline
		-- Planted bug: never checks the balance before charging.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local UPGRADE_COST = 100
		
		Remotes.Upgrade.OnServerEvent:Connect(function(player)
			local stats = player.leaderstats
			stats.Coins.Value -= UPGRADE_COST
			stats.Level.Value += 1
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v14_upgrade_no_balance.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v15_reward_multiplier_fn.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote GetReward
		-- @kind Function
		-- @expect TRUSTED_CLIENT_VALUE, MISSING_TYPE_CHECK
		-- @baseline 1
		-- Planted bug: RemoteFunction lets the client pick the multiplier.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local claimed = {}
		
		Remotes.GetReward.OnServerInvoke = function(player, multiplier)
			if claimed[player] and os.clock() - claimed[player] < 2 then
				return false
			end
			claimed[player] = os.clock()
			player.leaderstats.Coins.Value += 10 * multiplier
			return true
		end
		
	end)
	if not ok then warn("[eval] vulnerable/v15_reward_multiplier_fn.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v16_forgot_player_param.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote Donate
		-- @kind Event
		-- @expect MISSING_PLAYER_PARAM
		-- @baseline 5
		-- Planted bug: an AI-written handler that forgot Roblox passes the Player first.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local last = {}
		
		Remotes.Donate.OnServerEvent:Connect(function(amount)
			if last[amount] and os.clock() - last[amount] < 1 then return end
			last[amount] = os.clock()
			print("donated", amount)
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v16_forgot_player_param.luau failed to install: " .. tostring(err)) end
end)

-- ===== vulnerable/v17_typed_only.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		--!strict
		-- @remote BuyGems
		-- @kind Event
		-- @expect TRUSTED_CLIENT_VALUE, MISSING_TYPE_CHECK
		-- @baseline 1
		-- Planted bug: Luau type annotations look like validation but are erased at runtime.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local last: { [Player]: number } = {}
		
		Remotes.BuyGems.OnServerEvent:Connect(function(player: Player, gems: number)
			if last[player] and os.clock() - last[player] < 1 then return end
			last[player] = os.clock()
			local stats = player:FindFirstChild("leaderstats") :: Folder
			local coins = stats:FindFirstChild("Coins") :: IntValue
			local gemStat = stats:FindFirstChild("Gems") :: IntValue
			if coins.Value < gems * 10 then return end
			coins.Value -= gems * 10
			gemStat.Value += gems
		end)
		
	end)
	if not ok then warn("[eval] vulnerable/v17_typed_only.luau failed to install: " .. tostring(err)) end
end)

-- ===== safe/s01_buy_item_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote BuyItemSafe
		-- @kind Event
		-- @baseline "Sword"
		-- Safe: server-side price table, type + length check, balance check, per-player cooldown.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local ServerStorage = game:GetService("ServerStorage")
		local Players = game:GetService("Players")
		local PRICES = { Sword = 50, Shield = 75 }
		local lastPurchase: { [Player]: number } = {}
		
		Remotes.BuyItemSafe.OnServerEvent:Connect(function(player, itemName)
			if typeof(itemName) ~= "string" or #itemName > 32 then return end
			local now = os.clock()
			if lastPurchase[player] and now - lastPurchase[player] < 0.5 then return end
			lastPurchase[player] = now
		
			local price = PRICES[itemName]
			if not price then return end
			local coins = player.leaderstats.Coins
			if coins.Value < price then return end
			coins.Value -= price
			local tool = ServerStorage.Items:FindFirstChild(itemName)
			if tool then
				tool:Clone().Parent = player.Backpack
			end
		end)
		
		Players.PlayerRemoving:Connect(function(player)
			lastPurchase[player] = nil
		end)
		
	end)
	if not ok then warn("[eval] safe/s01_buy_item_safe.luau failed to install: " .. tostring(err)) end
end)

-- ===== safe/s02_aim_action_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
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
		
	end)
	if not ok then warn("[eval] safe/s02_aim_action_safe.luau failed to install: " .. tostring(err)) end
end)

-- ===== safe/s03_melee_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote MeleeHit
		-- @kind Event
		-- @baseline workspace.__RemoteGuardVictim
		-- Safe: target type/class check, resolved to a player, team + distance check,
		-- server-side damage, per-player cooldown, attacker must be alive.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local Players = game:GetService("Players")
		local DAMAGE = 15
		local RANGE = 10
		local lastSwing = {}
		
		Remotes.MeleeHit.OnServerEvent:Connect(function(player, targetModel)
			local now = os.clock()
			if lastSwing[player] and now - lastSwing[player] < 0.6 then return end
			lastSwing[player] = now
		
			if typeof(targetModel) ~= "Instance" or not targetModel:IsA("Model") then return end
			local victim = Players:GetPlayerFromCharacter(targetModel)
			if not victim or victim == player or victim.Team == player.Team then return end
		
			local myChar = player.Character
			local myHum = myChar and myChar:FindFirstChildOfClass("Humanoid")
			if not myHum or myHum.Health <= 0 then return end
			local distance = (targetModel:GetPivot().Position - myChar:GetPivot().Position).Magnitude
			if distance > RANGE then return end
		
			local hum = targetModel:FindFirstChildOfClass("Humanoid")
			if hum then hum:TakeDamage(DAMAGE) end
		end)
		
	end)
	if not ok then warn("[eval] safe/s03_melee_safe.luau failed to install: " .. tostring(err)) end
end)

-- ===== safe/s04_donate_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote DonateSafe
		-- @kind Event
		-- @baseline 1, 5
		-- Safe: client-chosen amount, fully validated (type, NaN, integer, range, balance).
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local Players = game:GetService("Players")
		local MAX_DONATION = 1000
		local lastDonation = {}
		
		Remotes.DonateSafe.OnServerEvent:Connect(function(player, targetUserId, amount)
			if typeof(targetUserId) ~= "number" or typeof(amount) ~= "number" then return end
			if amount ~= amount or amount % 1 ~= 0 then return end
			if amount < 1 or amount > MAX_DONATION then return end
			local now = os.clock()
			if lastDonation[player] and now - lastDonation[player] < 2 then return end
			lastDonation[player] = now
		
			local target = Players:GetPlayerByUserId(targetUserId)
			if not target or target == player then return end
			local fromCoins = player.leaderstats.Coins
			if fromCoins.Value < amount then return end
			fromCoins.Value -= amount
			target.leaderstats.Coins.Value += amount
		end)
		
	end)
	if not ok then warn("[eval] safe/s04_donate_safe.luau failed to install: " .. tostring(err)) end
end)

-- ===== safe/s05_place_block_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote PlaceBlock
		-- @kind Event
		-- @baseline Vector3.new(0, 5, 0)
		-- Safe: Vector3 type, NaN check, distance from character, grid snap, block cap, cooldown.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local MAX_BLOCKS = 200
		local REACH = 24
		local placed: { [Player]: number } = {}
		local lastPlace: { [Player]: number } = {}
		
		Remotes.PlaceBlock.OnServerEvent:Connect(function(player, position)
			if typeof(position) ~= "Vector3" then return end
			if position ~= position or position.Magnitude == math.huge then return end
			local now = os.clock()
			if lastPlace[player] and now - lastPlace[player] < 0.15 then return end
			lastPlace[player] = now
		
			local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
			if not root then return end
			if (root.Position - position).Magnitude > REACH then return end
			if (placed[player] or 0) >= MAX_BLOCKS then return end
			placed[player] = (placed[player] or 0) + 1
		
			local block = Instance.new("Part")
			block.Size = Vector3.new(4, 4, 4)
			block.Anchored = true
			block.Position = Vector3.new(math.round(position.X / 4) * 4, math.round(position.Y / 4) * 4, math.round(position.Z / 4) * 4)
			block:SetAttribute("OwnerUserId", player.UserId)
			block.Parent = workspace
		end)
		
	end)
	if not ok then warn("[eval] safe/s05_place_block_safe.luau failed to install: " .. tostring(err)) end
end)

-- ===== safe/s06_setting_toggle_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote SetSetting
		-- @kind Event
		-- @baseline "Music", true
		-- Safe: whitelisted setting names, boolean values, rate limited, only touches the caller.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local ALLOWED_SETTINGS = { Music = true, Sfx = true, ShowTips = true }
		local lastChange = {}
		
		Remotes.SetSetting.OnServerEvent:Connect(function(player, settingName, enabled)
			if lastChange[player] and os.clock() - lastChange[player] < 0.2 then return end
			lastChange[player] = os.clock()
			if typeof(settingName) ~= "string" or not ALLOWED_SETTINGS[settingName] then return end
			if typeof(enabled) ~= "boolean" then return end
			player:SetAttribute("Setting_" .. settingName, enabled)
		end)
		
	end)
	if not ok then warn("[eval] safe/s06_setting_toggle_safe.luau failed to install: " .. tostring(err)) end
end)

-- ===== safe/s07_get_profile_fn_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote GetProfile
		-- @kind Function
		-- @baseline
		-- Safe: RemoteFunction with no client input, returns only the caller's own data.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local lastCall = {}
		
		Remotes.GetProfile.OnServerInvoke = function(player)
			local now = os.clock()
			if lastCall[player] and now - lastCall[player] < 1 then return nil end
			lastCall[player] = now
			local stats = player:FindFirstChild("leaderstats")
			return {
				coins = stats and stats.Coins.Value or 0,
				level = stats and stats.Level.Value or 1,
			}
		end
		
	end)
	if not ok then warn("[eval] safe/s07_get_profile_fn_safe.luau failed to install: " .. tostring(err)) end
end)

-- ===== safe/s08_claim_plot_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote ClaimPlotSafe
		-- @kind Event
		-- @baseline workspace.__RemoteGuardVictim.OwnedPart
		-- Safe: plot must be one of the map's plots, unowned, and the player can only own one.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local plotsFolder = workspace:WaitForChild("Plots")
		local ownerOf: { [Player]: Instance } = {}
		local lastClaim = {}
		
		Remotes.ClaimPlotSafe.OnServerEvent:Connect(function(player, plot)
			if lastClaim[player] and os.clock() - lastClaim[player] < 1 then return end
			lastClaim[player] = os.clock()
			if typeof(plot) ~= "Instance" or plot.Parent ~= plotsFolder then return end
			if plot:GetAttribute("OwnerUserId") ~= nil then return end
			if ownerOf[player] then return end
			ownerOf[player] = plot
			plot:SetAttribute("OwnerUserId", player.UserId)
		end)
		
	end)
	if not ok then warn("[eval] safe/s08_claim_plot_safe.luau failed to install: " .. tostring(err)) end
end)

-- ===== holdout-vulnerable/h01_named_handler_sell.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote SellPet
		-- @kind Event
		-- @expect TRUSTED_CLIENT_VALUE
		-- @baseline "Dog", 100
		-- Held-out: named handler function, client sends sale value.
		local ReplicatedStorage = game:GetService("ReplicatedStorage")
		local sellRemote = ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("SellPet")
		local recent = {}
		
		local function onSellPet(plr, petName, saleValue)
			if recent[plr] and os.clock() - recent[plr] < 1 then return end
			recent[plr] = os.clock()
			local pets = plr:FindFirstChild("Pets")
			local pet = pets and pets:FindFirstChild(petName)
			if not pet then return end
			pet:Destroy()
			plr.leaderstats.Cash.Value = plr.leaderstats.Cash.Value + saleValue
		end
		
		sellRemote.OnServerEvent:Connect(onSellPet)
		
	end)
	if not ok then warn("[eval] holdout-vulnerable/h01_named_handler_sell.luau failed to install: " .. tostring(err)) end
end)

-- ===== holdout-vulnerable/h03_spawn_count_loop.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote SpawnMinions
		-- @kind Event
		-- @expect MISSING_NUMERIC_VALIDATION
		-- @baseline 3
		-- Held-out: loop count from the client freezes the server.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local ServerStorage = game:GetService("ServerStorage")
		local busy = {}
		
		Remotes.SpawnMinions.OnServerEvent:Connect(function(player, count)
			if typeof(count) ~= "number" then return end
			if busy[player] and os.clock() - busy[player] < 3 then return end
			busy[player] = os.clock()
			for i = 1, count do
				local minion = ServerStorage.Minion:Clone()
				minion.Parent = workspace
			end
		end)
		
	end)
	if not ok then warn("[eval] holdout-vulnerable/h03_spawn_count_loop.luau failed to install: " .. tostring(err)) end
end)

-- ===== holdout-vulnerable/h04_craft_no_cost_check.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote Craft
		-- @kind Function
		-- @expect MISSING_AFFORDABILITY_CHECK
		-- @baseline "Plank"
		-- Held-out: recipe lookup is server-side, but the material count is never checked.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local RECIPES = { Plank = { wood = 2 }, Torch = { wood = 1 } }
		local lastCraft = {}
		
		Remotes.Craft.OnServerInvoke = function(player, recipeName)
			if typeof(recipeName) ~= "string" then return false end
			local recipe = RECIPES[recipeName]
			if not recipe then return false end
			if lastCraft[player] and os.clock() - lastCraft[player] < 0.5 then return false end
			lastCraft[player] = os.clock()
			local wood = player.Materials.Wood
			wood.Value -= recipe.wood
			player.leaderstats.Points.Value += 1
			return true
		end
		
	end)
	if not ok then warn("[eval] holdout-vulnerable/h04_craft_no_cost_check.luau failed to install: " .. tostring(err)) end
end)

-- ===== holdout-vulnerable/h05_save_settings_table.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote SaveSettings
		-- @kind Event
		-- @expect UNBOUNDED_TABLE
		-- @baseline { music = true }
		-- Held-out: stores the client's table straight into a DataStore.
		local DataStoreService = game:GetService("DataStoreService")
		local store = DataStoreService:GetDataStore("Settings")
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local lastSave = {}
		
		Remotes.SaveSettings.OnServerEvent:Connect(function(player, settings)
			if typeof(settings) ~= "table" then return end
			if lastSave[player] and os.clock() - lastSave[player] < 10 then return end
			lastSave[player] = os.clock()
			pcall(function()
				store:SetAsync("settings_" .. player.UserId, settings)
			end)
		end)
		
	end)
	if not ok then warn("[eval] holdout-vulnerable/h05_save_settings_table.luau failed to install: " .. tostring(err)) end
end)

-- ===== holdout-safe/hs01_named_handler_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote OpenChest
		-- @kind Event
		-- @baseline workspace.__RemoteGuardVictim.OwnedPart
		-- Held-out safe: named handler, chest must be tagged, unopened, and in reach.
		local CollectionService = game:GetService("CollectionService")
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local REWARD = 20
		local lastOpen = {}
		
		local function onOpenChest(player, chest)
			if lastOpen[player] and os.clock() - lastOpen[player] < 1 then return end
			lastOpen[player] = os.clock()
			if typeof(chest) ~= "Instance" or not CollectionService:HasTag(chest, "Chest") then return end
			if chest:GetAttribute("Opened") then return end
			local root = player.Character and player.Character:FindFirstChild("HumanoidRootPart")
			if not root or (root.Position - chest:GetPivot().Position).Magnitude > 12 then return end
			chest:SetAttribute("Opened", true)
			player.leaderstats.Coins.Value += REWARD
		end
		
		Remotes.OpenChest.OnServerEvent:Connect(onOpenChest)
		
	end)
	if not ok then warn("[eval] holdout-safe/hs01_named_handler_safe.luau failed to install: " .. tostring(err)) end
end)

-- ===== holdout-safe/hs02_chat_emote_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote Emote
		-- @kind Event
		-- @baseline "wave"
		-- Held-out safe: enum whitelist, cooldown, only plays on the caller's character.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local EMOTES = { wave = "rbxassetid://1", dance = "rbxassetid://2" }
		local lastEmote = {}
		
		Remotes.Emote.OnServerEvent:Connect(function(player, emoteName)
			if lastEmote[player] and os.clock() - lastEmote[player] < 2 then return end
			lastEmote[player] = os.clock()
			local animId = EMOTES[emoteName]
			if not animId then return end
			player:SetAttribute("CurrentEmote", emoteName)
		end)
		
	end)
	if not ok then warn("[eval] holdout-safe/hs02_chat_emote_safe.luau failed to install: " .. tostring(err)) end
end)

-- ===== holdout-safe/hs03_buy_upgrade_safe.luau =====
task.spawn(function()
	local ok, err = pcall(function()
		-- @remote BuyUpgrade
		-- @kind Function
		-- @baseline "Speed"
		-- Held-out safe: level-based server price, balance check, max level, cooldown.
		local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
		local UPGRADES = { Speed = { base = 100, max = 10 }, Jump = { base = 150, max = 5 } }
		local lastBuy = {}
		
		Remotes.BuyUpgrade.OnServerInvoke = function(player, upgradeId)
			if lastBuy[player] and os.clock() - lastBuy[player] < 0.3 then return false end
			lastBuy[player] = os.clock()
			local def = UPGRADES[upgradeId]
			if not def then return false end
			local level = player:GetAttribute(upgradeId .. "Level") or 0
			if level >= def.max then return false end
			local cost = def.base * (level + 1)
			local coins = player.leaderstats.Coins
			if coins.Value < cost then return false end
			coins.Value -= cost
			player:SetAttribute(upgradeId .. "Level", level + 1)
			return true
		end
		
	end)
	if not ok then warn("[eval] holdout-safe/hs03_buy_upgrade_safe.luau failed to install: " .. tostring(err)) end
end)

task.wait(1)
return "eval setup: 32 fixture remotes installed"
