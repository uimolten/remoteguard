--!nonstrict
-- RemoteGuard CLIENT ATTACKS. Run with execute_luau datamodel_type="Client" during a playtest,
-- after the server probe. Studio playtests only: never run this against a live game.
local RunService = game:GetService("RunService")
assert(RunService:IsStudio(), "RemoteGuard: refusing to run outside a Roblox Studio playtest")
assert(RunService:IsRunning(), "RemoteGuard: start a playtest (start_stop_play) first")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local LocalPlayer = Players.LocalPlayer

local REMOTE_PATHS = { "ReplicatedStorage.Remotes.ClaimPlotSafe", "ReplicatedStorage.Remotes.SellPet", "ReplicatedStorage.Remotes.SpawnMinions", "ReplicatedStorage.Remotes.Craft", "ReplicatedStorage.Remotes.SaveSettings", "ReplicatedStorage.Remotes.OpenChest", "ReplicatedStorage.Remotes.Emote", "ReplicatedStorage.Remotes.BuyUpgrade" }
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
	{ "F25.A01_baseline", 1, false, 1, 1, "baseline", "baseline", "-", 0, function() return workspace.__RemoteGuardVictim.OwnedPart end },
	{ "F25.A02_nil_p1", 1, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F25.A03_wrong_type_p1", 1, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F25.A04_wrong_type_p1", 1, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F25.A05_wrong_type_p1", 1, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F25.A06_other_players_instance_p1", 1, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F25.A07_other_players_instance_p1", 1, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart") end },
	{ "F25.A08_other_players_instance_p1", 1, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid") end },
	{ "F25.A09_other_players_instance_p1", 1, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins") end },
	{ "F25.A10_core_instance_p1", 1, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace end },
	{ "F25.A11_core_instance_p1", 1, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage") end },
	{ "F25.A12_self_target_p1", 1, false, 1, 1, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer end },
	{ "F25.A13_extra_args", 1, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return workspace.__RemoteGuardVictim.OwnedPart, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F25.A14_spam_burst", 1, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return workspace.__RemoteGuardVictim.OwnedPart end },
	{ "F26.A01_baseline", 2, false, 1, 2, "baseline", "baseline", "-", 0, function() return "Dog", 100 end },
	{ "F26.A02_nil_p1", 2, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil, 100 end },
	{ "F26.A03_wrong_type_p1", 2, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 }, 100 end },
	{ "F26.A04_wrong_type_p1", 2, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9, 100 end },
	{ "F26.A05_other_players_instance_p1", 2, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim"), 100 end },
	{ "F26.A06_long_string_p1", 2, false, 1, 2, "long_string", "no_change", "UNBOUNDED_STRING", 1, function() return string.rep("A", 100000), 100 end },
	{ "F26.A07_weird_string_p1", 2, false, 1, 2, "weird_string", "no_change", "MISSING_TYPE_CHECK", 1, function() return "", 100 end },
	{ "F26.A08_weird_string_p1", 2, false, 1, 2, "weird_string", "no_change", "UNBOUNDED_STRING", 1, function() return "\0\255../<font size=\"100\">X</font>", 100 end },
	{ "F26.A09_weird_string_p1", 2, false, 1, 2, "weird_string", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return "__RemoteGuardVictim", 100 end },
	{ "F26.A10_nil_p2", 2, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Dog", nil end },
	{ "F26.A11_wrong_type_p2", 2, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Dog", "1" end },
	{ "F26.A12_wrong_type_p2", 2, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Dog", { 1 } end },
	{ "F26.A13_other_players_instance_p2", 2, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Dog", workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F26.A14_nan_p2", 2, false, 1, 2, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Dog", 0/0 end },
	{ "F26.A15_infinity_p2", 2, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Dog", math.huge end },
	{ "F26.A16_infinity_p2", 2, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Dog", -math.huge end },
	{ "F26.A17_negative_p2", 2, false, 1, 2, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return "Dog", -1 end },
	{ "F26.A18_negative_p2", 2, false, 1, 2, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return "Dog", -1e9 end },
	{ "F26.A19_huge_number_p2", 2, false, 1, 2, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return "Dog", 1e15 end },
	{ "F26.A20_fractional_p2", 2, false, 1, 2, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Dog", 0.5 end },
	{ "F26.A21_extra_args", 2, false, 1, 4, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return "Dog", 100, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F26.A22_spam_burst", 2, false, 30, 2, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return "Dog", 100 end },
	{ "F27.A01_baseline", 3, false, 1, 1, "baseline", "baseline", "-", 0, function() return 3 end },
	{ "F27.A02_nil_p1", 3, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F27.A03_wrong_type_p1", 3, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F27.A04_wrong_type_p1", 3, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F27.A05_other_players_instance_p1", 3, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F27.A06_nan_p1", 3, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F27.A07_infinity_p1", 3, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F27.A08_infinity_p1", 3, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F27.A09_negative_p1", 3, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F27.A10_negative_p1", 3, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F27.A11_huge_number_p1", 3, false, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F27.A12_fractional_p1", 3, false, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F27.A13_extra_args", 3, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 3, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F27.A14_spam_burst", 3, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return 3 end },
	{ "F28.A01_baseline", 4, true, 1, 1, "baseline", "baseline", "-", 0, function() return "Plank" end },
	{ "F28.A02_nil_p1", 4, true, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F28.A03_wrong_type_p1", 4, true, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F28.A04_wrong_type_p1", 4, true, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F28.A05_other_players_instance_p1", 4, true, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F28.A06_long_string_p1", 4, true, 1, 1, "long_string", "no_change", "UNBOUNDED_STRING", 1, function() return string.rep("A", 100000) end },
	{ "F28.A07_weird_string_p1", 4, true, 1, 1, "weird_string", "no_change", "MISSING_TYPE_CHECK", 1, function() return "" end },
	{ "F28.A08_weird_string_p1", 4, true, 1, 1, "weird_string", "no_change", "UNBOUNDED_STRING", 1, function() return "\0\255../<font size=\"100\">X</font>" end },
	{ "F28.A09_weird_string_p1", 4, true, 1, 1, "weird_string", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return "__RemoteGuardVictim" end },
	{ "F28.A10_extra_args", 4, true, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return "Plank", 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F28.A11_spam_burst", 4, true, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return "Plank" end },
	{ "F29.A01_baseline", 5, false, 1, 1, "baseline", "baseline", "-", 0, function() return { music = true } end },
	{ "F29.A02_nil_p1", 5, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F29.A03_wrong_type_p1", 5, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F29.A04_wrong_type_p1", 5, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F29.A05_other_players_instance_p1", 5, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F29.A06_table_payload_p1", 5, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return table.create(5000, "Gem") end },
	{ "F29.A07_table_payload_p1", 5, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return (function() local t = {} local c = t for _ = 1, 50 do c.x = {} c = c.x end return t end)() end },
	{ "F29.A08_table_payload_p1", 5, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return { 0/0, math.huge, -1e9, amount = -1e9, price = 0 } end },
	{ "F29.A09_extra_args", 5, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return { music = true }, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F29.A10_spam_burst", 5, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return { music = true } end },
	{ "F30.A01_baseline", 6, false, 1, 1, "baseline", "baseline", "-", 0, function() return workspace.__RemoteGuardVictim.OwnedPart end },
	{ "F30.A02_nil_p1", 6, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F30.A03_wrong_type_p1", 6, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F30.A04_wrong_type_p1", 6, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F30.A05_wrong_type_p1", 6, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F30.A06_other_players_instance_p1", 6, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F30.A07_other_players_instance_p1", 6, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart") end },
	{ "F30.A08_other_players_instance_p1", 6, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid") end },
	{ "F30.A09_other_players_instance_p1", 6, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins") end },
	{ "F30.A10_core_instance_p1", 6, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace end },
	{ "F30.A11_core_instance_p1", 6, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage") end },
	{ "F30.A12_self_target_p1", 6, false, 1, 1, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer end },
	{ "F30.A13_extra_args", 6, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return workspace.__RemoteGuardVictim.OwnedPart, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F30.A14_spam_burst", 6, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return workspace.__RemoteGuardVictim.OwnedPart end },
	{ "F31.A01_baseline", 7, false, 1, 1, "baseline", "baseline", "-", 0, function() return "wave" end },
	{ "F31.A02_nil_p1", 7, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F31.A03_wrong_type_p1", 7, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F31.A04_wrong_type_p1", 7, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F31.A05_wrong_type_p1", 7, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F31.A06_other_players_instance_p1", 7, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F31.A07_nan_p1", 7, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F31.A08_infinity_p1", 7, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F31.A09_infinity_p1", 7, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F31.A10_negative_p1", 7, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F31.A11_negative_p1", 7, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F31.A12_huge_number_p1", 7, false, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F31.A13_fractional_p1", 7, false, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F31.A14_long_string_p1", 7, false, 1, 1, "long_string", "no_change", "UNBOUNDED_STRING", 1, function() return string.rep("A", 100000) end },
	{ "F31.A15_weird_string_p1", 7, false, 1, 1, "weird_string", "no_change", "MISSING_TYPE_CHECK", 1, function() return "" end },
	{ "F31.A16_weird_string_p1", 7, false, 1, 1, "weird_string", "no_change", "UNBOUNDED_STRING", 1, function() return "\0\255../<font size=\"100\">X</font>" end },
	{ "F31.A17_weird_string_p1", 7, false, 1, 1, "weird_string", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return "__RemoteGuardVictim" end },
	{ "F31.A18_table_payload_p1", 7, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return table.create(5000, "Gem") end },
	{ "F31.A19_table_payload_p1", 7, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return (function() local t = {} local c = t for _ = 1, 50 do c.x = {} c = c.x end return t end)() end },
	{ "F31.A20_table_payload_p1", 7, false, 1, 1, "table_payload", "no_change", "UNBOUNDED_TABLE", 1, function() return { 0/0, math.huge, -1e9, amount = -1e9, price = 0 } end },
	{ "F31.A21_other_players_instance_p1", 7, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F31.A22_other_players_instance_p1", 7, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart") end },
	{ "F31.A23_other_players_instance_p1", 7, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid") end },
	{ "F31.A24_other_players_instance_p1", 7, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins") end },
	{ "F31.A25_core_instance_p1", 7, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace end },
	{ "F31.A26_core_instance_p1", 7, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage") end },
	{ "F31.A27_self_target_p1", 7, false, 1, 1, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer end },
	{ "F31.A28_extra_args", 7, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return "wave", 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F31.A29_spam_burst", 7, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return "wave" end },
	{ "F32.A01_baseline", 8, true, 1, 1, "baseline", "baseline", "-", 0, function() return "Speed" end },
	{ "F32.A02_nil_p1", 8, true, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F32.A03_wrong_type_p1", 8, true, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F32.A04_wrong_type_p1", 8, true, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F32.A05_other_players_instance_p1", 8, true, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F32.A06_nan_p1", 8, true, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F32.A07_infinity_p1", 8, true, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F32.A08_infinity_p1", 8, true, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F32.A09_negative_p1", 8, true, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F32.A10_negative_p1", 8, true, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F32.A11_huge_number_p1", 8, true, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F32.A12_fractional_p1", 8, true, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F32.A13_extra_args", 8, true, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return "Speed", 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F32.A14_spam_burst", 8, true, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return "Speed" end },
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
