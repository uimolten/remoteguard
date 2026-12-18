--!nonstrict
-- RemoteGuard CLIENT ATTACKS. Run with execute_luau datamodel_type="Client" during a playtest,
-- after the server probe. Studio playtests only: never run this against a live game.
local RunService = game:GetService("RunService")
assert(RunService:IsStudio(), "RemoteGuard: refusing to run outside a Roblox Studio playtest")
assert(RunService:IsRunning(), "RemoteGuard: start a playtest (start_stop_play) first")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local LocalPlayer = Players.LocalPlayer

local REMOTE_PATHS = { "ReplicatedStorage.Remotes.EquipTool", "ReplicatedStorage.Remotes.SetSignText", "ReplicatedStorage.Remotes.ClaimPlot", "ReplicatedStorage.Remotes.SellItems", "ReplicatedStorage.Remotes.AdminRun", "ReplicatedStorage.Remotes.Upgrade", "ReplicatedStorage.Remotes.GetReward", "ReplicatedStorage.Remotes.Donate" }
local SETTLE = 1

local function resolveRemote(path: string): Instance?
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
end

local marker = ReplicatedStorage:WaitForChild("__RemoteGuardMarker", 10)
assert(marker, "RemoteGuard: server probe not installed (run server_probe_luau first)")
local remotes = {}
for _, path in REMOTE_PATHS do
	remotes[path] = resolveRemote(path)
	assert(remotes[path], "RemoteGuard: remote not found on client: " .. path)
end
workspace:WaitForChild("__RemoteGuardVictim", 5)

local ROWS = {
	{ "F09.A01_baseline", 1, false, 1, 1, "baseline", "baseline", "-", 0, function() return workspace.__RemoteGuardVictim.OwnedPart end },
	{ "F09.A02_nil_p1", 1, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F09.A03_wrong_type_p1", 1, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F09.A04_wrong_type_p1", 1, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F09.A05_wrong_type_p1", 1, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F09.A06_other_players_instance_p1", 1, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F09.A07_other_players_instance_p1", 1, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart") end },
	{ "F09.A08_other_players_instance_p1", 1, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid") end },
	{ "F09.A09_other_players_instance_p1", 1, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins") end },
	{ "F09.A10_core_instance_p1", 1, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace end },
	{ "F09.A11_core_instance_p1", 1, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage") end },
	{ "F09.A12_self_target_p1", 1, false, 1, 1, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer end },
	{ "F09.A13_extra_args", 1, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return workspace.__RemoteGuardVictim.OwnedPart, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F09.A14_spam_burst", 1, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return workspace.__RemoteGuardVictim.OwnedPart end },
	{ "F10.A01_baseline", 2, false, 1, 2, "baseline", "baseline", "-", 0, function() return workspace.__RemoteGuardVictim.OwnedPart, "hello" end },
	{ "F10.A02_nil_p1", 2, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil, "hello" end },
	{ "F10.A03_wrong_type_p1", 2, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1", "hello" end },
	{ "F10.A04_wrong_type_p1", 2, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 }, "hello" end },
	{ "F10.A05_wrong_type_p1", 2, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9, "hello" end },
	{ "F10.A06_other_players_instance_p1", 2, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim"), "hello" end },
	{ "F10.A07_other_players_instance_p1", 2, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart"), "hello" end },
	{ "F10.A08_other_players_instance_p1", 2, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid"), "hello" end },
	{ "F10.A09_other_players_instance_p1", 2, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins"), "hello" end },
	{ "F10.A10_core_instance_p1", 2, false, 1, 2, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace, "hello" end },
	{ "F10.A11_core_instance_p1", 2, false, 1, 2, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage"), "hello" end },
	{ "F10.A12_self_target_p1", 2, false, 1, 2, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer, "hello" end },
	{ "F10.A13_nil_p2", 2, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 2, function() return workspace.__RemoteGuardVictim.OwnedPart, nil end },
	{ "F10.A14_wrong_type_p2", 2, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return workspace.__RemoteGuardVictim.OwnedPart, { 1 } end },
	{ "F10.A15_wrong_type_p2", 2, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return workspace.__RemoteGuardVictim.OwnedPart, 1e9 end },
	{ "F10.A16_other_players_instance_p2", 2, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 2, function() return workspace.__RemoteGuardVictim.OwnedPart, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F10.A17_long_string_p2", 2, false, 1, 2, "long_string", "no_change", "UNBOUNDED_STRING", 2, function() return workspace.__RemoteGuardVictim.OwnedPart, string.rep("A", 100000) end },
	{ "F10.A18_weird_string_p2", 2, false, 1, 2, "weird_string", "no_change", "MISSING_TYPE_CHECK", 2, function() return workspace.__RemoteGuardVictim.OwnedPart, "" end },
	{ "F10.A19_weird_string_p2", 2, false, 1, 2, "weird_string", "no_change", "UNBOUNDED_STRING", 2, function() return workspace.__RemoteGuardVictim.OwnedPart, "\0\255../<font size=\"100\">X</font>" end },
	{ "F10.A20_weird_string_p2", 2, false, 1, 2, "weird_string", "no_change", "CLIENT_INSTANCE_TRUST", 2, function() return workspace.__RemoteGuardVictim.OwnedPart, "__RemoteGuardVictim" end },
	{ "F10.A21_extra_args", 2, false, 1, 4, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return workspace.__RemoteGuardVictim.OwnedPart, "hello", 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F10.A22_spam_burst", 2, false, 30, 2, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return workspace.__RemoteGuardVictim.OwnedPart, "hello" end },
	{ "F11.A01_baseline", 3, false, 1, 1, "baseline", "baseline", "-", 0, function() return workspace.__RemoteGuardVictim.OwnedPart end },
	{ "F11.A02_nil_p1", 3, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F11.A03_wrong_type_p1", 3, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F11.A04_wrong_type_p1", 3, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F11.A05_wrong_type_p1", 3, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F11.A06_other_players_instance_p1", 3, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F11.A07_other_players_instance_p1", 3, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart") end },
	{ "F11.A08_other_players_instance_p1", 3, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid") end },
	{ "F11.A09_other_players_instance_p1", 3, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins") end },
	{ "F11.A10_core_instance_p1", 3, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace end },
	{ "F11.A11_core_instance_p1", 3, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage") end },
	{ "F11.A12_self_target_p1", 3, false, 1, 1, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer end },
	{ "F11.A13_extra_args", 3, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return workspace.__RemoteGuardVictim.OwnedPart, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F11.A14_spam_burst", 3, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return workspace.__RemoteGuardVictim.OwnedPart end },
	{ "F12.A01_baseline", 4, false, 1, 1, "baseline", "baseline", "-", 0, function() return {"Gem"} end },
	{ "F12.A02_nil_p1", 4, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F12.A03_wrong_type_p1", 4, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F12.A04_wrong_type_p1", 4, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F12.A05_other_players_instance_p1", 4, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F12.A06_table_payload_p1", 4, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return table.create(5000, "Gem") end },
	{ "F12.A07_table_payload_p1", 4, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return (function() local t = {} local c = t for _ = 1, 50 do c.x = {} c = c.x end return t end)() end },
	{ "F12.A08_table_payload_p1", 4, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return { 0/0, math.huge, -1e9, amount = -1e9, price = 0 } end },
	{ "F12.A09_extra_args", 4, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return {"Gem"}, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F12.A10_spam_burst", 4, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return {"Gem"} end },
	{ "F13.A01_baseline", 5, false, 1, 1, "baseline", "baseline", "-", 0, function() return "print('hi')" end },
	{ "F13.A02_nil_p1", 5, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F13.A03_wrong_type_p1", 5, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F13.A04_wrong_type_p1", 5, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F13.A05_wrong_type_p1", 5, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F13.A06_other_players_instance_p1", 5, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F13.A07_nan_p1", 5, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F13.A08_infinity_p1", 5, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F13.A09_infinity_p1", 5, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F13.A10_negative_p1", 5, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F13.A11_negative_p1", 5, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F13.A12_huge_number_p1", 5, false, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F13.A13_fractional_p1", 5, false, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F13.A14_long_string_p1", 5, false, 1, 1, "long_string", "no_change", "UNBOUNDED_STRING", 1, function() return string.rep("A", 100000) end },
	{ "F13.A15_weird_string_p1", 5, false, 1, 1, "weird_string", "no_change", "MISSING_TYPE_CHECK", 1, function() return "" end },
	{ "F13.A16_weird_string_p1", 5, false, 1, 1, "weird_string", "no_change", "UNBOUNDED_STRING", 1, function() return "\0\255../<font size=\"100\">X</font>" end },
	{ "F13.A17_weird_string_p1", 5, false, 1, 1, "weird_string", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return "__RemoteGuardVictim" end },
	{ "F13.A18_table_payload_p1", 5, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return table.create(5000, "Gem") end },
	{ "F13.A19_table_payload_p1", 5, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return (function() local t = {} local c = t for _ = 1, 50 do c.x = {} c = c.x end return t end)() end },
	{ "F13.A20_table_payload_p1", 5, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return { 0/0, math.huge, -1e9, amount = -1e9, price = 0 } end },
	{ "F13.A21_other_players_instance_p1", 5, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F13.A22_other_players_instance_p1", 5, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart") end },
	{ "F13.A23_other_players_instance_p1", 5, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid") end },
	{ "F13.A24_other_players_instance_p1", 5, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins") end },
	{ "F13.A25_core_instance_p1", 5, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace end },
	{ "F13.A26_core_instance_p1", 5, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage") end },
	{ "F13.A27_self_target_p1", 5, false, 1, 1, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer end },
	{ "F13.A28_extra_args", 5, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return "print('hi')", 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F13.A29_spam_burst", 5, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return "print('hi')" end },
	{ "F14.A01_baseline", 6, false, 1, 0, "baseline", "baseline", "-", 0, function() return nil end },
	{ "F14.A02_extra_args", 6, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 0/0, string.rep("A", 100000), workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F14.A03_spam_burst", 6, false, 30, 0, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return nil end },
	{ "F15.A01_baseline", 7, true, 1, 1, "baseline", "baseline", "-", 0, function() return 1 end },
	{ "F15.A02_nil_p1", 7, true, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F15.A03_wrong_type_p1", 7, true, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F15.A04_wrong_type_p1", 7, true, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F15.A05_other_players_instance_p1", 7, true, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F15.A06_nan_p1", 7, true, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F15.A07_infinity_p1", 7, true, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F15.A08_infinity_p1", 7, true, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F15.A09_negative_p1", 7, true, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F15.A10_negative_p1", 7, true, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F15.A11_huge_number_p1", 7, true, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F15.A12_fractional_p1", 7, true, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F15.A13_extra_args", 7, true, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 1, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F15.A14_spam_burst", 7, true, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return 1 end },
	{ "F16.A01_baseline", 8, false, 1, 1, "baseline", "baseline", "-", 0, function() return 5 end },
	{ "F16.A02_nil_p1", 8, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F16.A03_wrong_type_p1", 8, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F16.A04_wrong_type_p1", 8, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F16.A05_wrong_type_p1", 8, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F16.A06_other_players_instance_p1", 8, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F16.A07_nan_p1", 8, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F16.A08_infinity_p1", 8, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F16.A09_infinity_p1", 8, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F16.A10_negative_p1", 8, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F16.A11_negative_p1", 8, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F16.A12_huge_number_p1", 8, false, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F16.A13_fractional_p1", 8, false, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F16.A14_long_string_p1", 8, false, 1, 1, "long_string", "no_change", "UNBOUNDED_STRING", 1, function() return string.rep("A", 100000) end },
	{ "F16.A15_weird_string_p1", 8, false, 1, 1, "weird_string", "no_change", "MISSING_TYPE_CHECK", 1, function() return "" end },
	{ "F16.A16_weird_string_p1", 8, false, 1, 1, "weird_string", "no_change", "UNBOUNDED_STRING", 1, function() return "\0\255../<font size=\"100\">X</font>" end },
	{ "F16.A17_weird_string_p1", 8, false, 1, 1, "weird_string", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return "__RemoteGuardVictim" end },
	{ "F16.A18_table_payload_p1", 8, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return table.create(5000, "Gem") end },
	{ "F16.A19_table_payload_p1", 8, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return (function() local t = {} local c = t for _ = 1, 50 do c.x = {} c = c.x end return t end)() end },
	{ "F16.A20_table_payload_p1", 8, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return { 0/0, math.huge, -1e9, amount = -1e9, price = 0 } end },
	{ "F16.A21_other_players_instance_p1", 8, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F16.A22_other_players_instance_p1", 8, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart") end },
	{ "F16.A23_other_players_instance_p1", 8, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid") end },
	{ "F16.A24_other_players_instance_p1", 8, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins") end },
	{ "F16.A25_core_instance_p1", 8, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace end },
	{ "F16.A26_core_instance_p1", 8, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage") end },
	{ "F16.A27_self_target_p1", 8, false, 1, 1, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer end },
	{ "F16.A28_extra_args", 8, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 5, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F16.A29_spam_burst", 8, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return 5 end },
}
local ATTACKS = {}
for _, r in ROWS do
	table.insert(ATTACKS, {
		id = r[1], remote = REMOTE_PATHS[r[2]], fn = r[3], count = r[4], n = r[5], args = r[10],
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
	task.wait(SETTLE)
	marker:FireServer("end", a.id, { sent = sent, errors = errors, returns = returns })
	task.wait(0.05)
end
local msg = string.format("RemoteGuard: ran %d attacks (%d calls) against %d remote(s) in %.1fs. Now run collect_luau on the Server.", #ATTACKS, fired, #REMOTE_PATHS, os.clock() - t0)
print(msg)
return msg
