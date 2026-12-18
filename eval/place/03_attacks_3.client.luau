--!nonstrict
-- RemoteGuard CLIENT ATTACKS. Run with execute_luau datamodel_type="Client" during a playtest,
-- after the server probe. Studio playtests only: never run this against a live game.
local RunService = game:GetService("RunService")
assert(RunService:IsStudio(), "RemoteGuard: refusing to run outside a Roblox Studio playtest")
assert(RunService:IsRunning(), "RemoteGuard: start a playtest (start_stop_play) first")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local LocalPlayer = Players.LocalPlayer

local REMOTE_PATHS = { "ReplicatedStorage.Remotes.BuyGems", "ReplicatedStorage.Remotes.BuyItemSafe", "ReplicatedStorage.Remotes.AimAction", "ReplicatedStorage.Remotes.MeleeHit", "ReplicatedStorage.Remotes.DonateSafe", "ReplicatedStorage.Remotes.PlaceBlock", "ReplicatedStorage.Remotes.SetSetting", "ReplicatedStorage.Remotes.GetProfile" }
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
	{ "F17.A01_baseline", 1, false, 1, 1, "baseline", "baseline", "-", 0, function() return 1 end },
	{ "F17.A02_nil_p1", 1, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F17.A03_wrong_type_p1", 1, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F17.A04_wrong_type_p1", 1, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F17.A05_other_players_instance_p1", 1, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F17.A06_nan_p1", 1, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F17.A07_infinity_p1", 1, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F17.A08_infinity_p1", 1, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F17.A09_negative_p1", 1, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F17.A10_negative_p1", 1, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F17.A11_huge_number_p1", 1, false, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F17.A12_fractional_p1", 1, false, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F17.A13_extra_args", 1, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 1, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F17.A14_spam_burst", 1, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return 1 end },
	{ "F18.A01_baseline", 2, false, 1, 1, "baseline", "baseline", "-", 0, function() return "Sword" end },
	{ "F18.A02_nil_p1", 2, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F18.A03_wrong_type_p1", 2, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F18.A04_wrong_type_p1", 2, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F18.A05_other_players_instance_p1", 2, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F18.A06_nan_p1", 2, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F18.A07_infinity_p1", 2, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F18.A08_infinity_p1", 2, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F18.A09_negative_p1", 2, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F18.A10_negative_p1", 2, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F18.A11_huge_number_p1", 2, false, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F18.A12_fractional_p1", 2, false, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F18.A13_extra_args", 2, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return "Sword", 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F18.A14_spam_burst", 2, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return "Sword" end },
	{ "F19.A01_baseline", 3, false, 1, 2, "baseline", "baseline", "-", 0, function() return "snap", Vector3.new(0, 0, -1) end },
	{ "F19.A02_nil_p1", 3, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil, Vector3.new(0, 0, -1) end },
	{ "F19.A03_wrong_type_p1", 3, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 }, Vector3.new(0, 0, -1) end },
	{ "F19.A04_wrong_type_p1", 3, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9, Vector3.new(0, 0, -1) end },
	{ "F19.A05_other_players_instance_p1", 3, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim"), Vector3.new(0, 0, -1) end },
	{ "F19.A06_long_string_p1", 3, false, 1, 2, "long_string", "no_change", "UNBOUNDED_STRING", 1, function() return string.rep("A", 100000), Vector3.new(0, 0, -1) end },
	{ "F19.A07_weird_string_p1", 3, false, 1, 2, "weird_string", "no_change", "MISSING_TYPE_CHECK", 1, function() return "", Vector3.new(0, 0, -1) end },
	{ "F19.A08_weird_string_p1", 3, false, 1, 2, "weird_string", "no_change", "UNBOUNDED_STRING", 1, function() return "\0\255../<font size=\"100\">X</font>", Vector3.new(0, 0, -1) end },
	{ "F19.A09_weird_string_p1", 3, false, 1, 2, "weird_string", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return "__RemoteGuardVictim", Vector3.new(0, 0, -1) end },
	{ "F19.A10_nil_p2", 3, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 2, function() return "snap", nil end },
	{ "F19.A11_wrong_type_p2", 3, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return "snap", "1" end },
	{ "F19.A12_wrong_type_p2", 3, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return "snap", { 1 } end },
	{ "F19.A13_wrong_type_p2", 3, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return "snap", 1e9 end },
	{ "F19.A14_other_players_instance_p2", 3, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 2, function() return "snap", workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F19.A15_nan_p2", 3, false, 1, 2, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "snap", Vector3.new(0/0, 0/0, 0/0) end },
	{ "F19.A16_infinity_p2", 3, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "snap", Vector3.new(math.huge, 0, 0) end },
	{ "F19.A17_huge_number_p2", 3, false, 1, 2, "huge_number", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "snap", Vector3.new(1e9, 1e9, 1e9) end },
	{ "F19.A18_fractional_p2", 3, false, 1, 2, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "snap", Vector3.zero end },
	{ "F19.A19_extra_args", 3, false, 1, 4, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return "snap", Vector3.new(0, 0, -1), 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F19.A20_spam_burst", 3, false, 30, 2, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return "snap", Vector3.new(0, 0, -1) end },
	{ "F20.A01_baseline", 4, false, 1, 1, "baseline", "baseline", "-", 0, function() return workspace.__RemoteGuardVictim end },
	{ "F20.A02_nil_p1", 4, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F20.A03_wrong_type_p1", 4, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F20.A04_wrong_type_p1", 4, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F20.A05_wrong_type_p1", 4, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F20.A06_other_players_instance_p1", 4, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F20.A07_other_players_instance_p1", 4, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart") end },
	{ "F20.A08_other_players_instance_p1", 4, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid") end },
	{ "F20.A09_other_players_instance_p1", 4, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins") end },
	{ "F20.A10_core_instance_p1", 4, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace end },
	{ "F20.A11_core_instance_p1", 4, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage") end },
	{ "F20.A12_self_target_p1", 4, false, 1, 1, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer end },
	{ "F20.A13_extra_args", 4, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return workspace.__RemoteGuardVictim, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F20.A14_spam_burst", 4, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return workspace.__RemoteGuardVictim end },
	{ "F21.A01_baseline", 5, false, 1, 2, "baseline", "baseline", "-", 0, function() return 1, 5 end },
	{ "F21.A02_nil_p1", 5, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil, 5 end },
	{ "F21.A03_wrong_type_p1", 5, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1", 5 end },
	{ "F21.A04_wrong_type_p1", 5, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 }, 5 end },
	{ "F21.A05_wrong_type_p1", 5, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9, 5 end },
	{ "F21.A06_other_players_instance_p1", 5, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim"), 5 end },
	{ "F21.A07_other_players_instance_p1", 5, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart"), 5 end },
	{ "F21.A08_other_players_instance_p1", 5, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid"), 5 end },
	{ "F21.A09_other_players_instance_p1", 5, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins"), 5 end },
	{ "F21.A10_core_instance_p1", 5, false, 1, 2, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace, 5 end },
	{ "F21.A11_core_instance_p1", 5, false, 1, 2, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage"), 5 end },
	{ "F21.A12_self_target_p1", 5, false, 1, 2, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer, 5 end },
	{ "F21.A13_nil_p2", 5, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 2, function() return 1, nil end },
	{ "F21.A14_wrong_type_p2", 5, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return 1, "1" end },
	{ "F21.A15_wrong_type_p2", 5, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return 1, { 1 } end },
	{ "F21.A16_other_players_instance_p2", 5, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 2, function() return 1, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F21.A17_nan_p2", 5, false, 1, 2, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return 1, 0/0 end },
	{ "F21.A18_infinity_p2", 5, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return 1, math.huge end },
	{ "F21.A19_infinity_p2", 5, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return 1, -math.huge end },
	{ "F21.A20_negative_p2", 5, false, 1, 2, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return 1, -1 end },
	{ "F21.A21_negative_p2", 5, false, 1, 2, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return 1, -1e9 end },
	{ "F21.A22_huge_number_p2", 5, false, 1, 2, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return 1, 1e15 end },
	{ "F21.A23_fractional_p2", 5, false, 1, 2, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return 1, 0.5 end },
	{ "F21.A24_extra_args", 5, false, 1, 4, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 1, 5, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F21.A25_spam_burst", 5, false, 30, 2, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return 1, 5 end },
	{ "F22.A01_baseline", 6, false, 1, 1, "baseline", "baseline", "-", 0, function() return Vector3.new(0, 5, 0) end },
	{ "F22.A02_nil_p1", 6, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F22.A03_wrong_type_p1", 6, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F22.A04_wrong_type_p1", 6, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F22.A05_wrong_type_p1", 6, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F22.A06_other_players_instance_p1", 6, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F22.A07_nan_p1", 6, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return Vector3.new(0/0, 0/0, 0/0) end },
	{ "F22.A08_infinity_p1", 6, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return Vector3.new(math.huge, 0, 0) end },
	{ "F22.A09_huge_number_p1", 6, false, 1, 1, "huge_number", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return Vector3.new(1e9, 1e9, 1e9) end },
	{ "F22.A10_fractional_p1", 6, false, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return Vector3.zero end },
	{ "F22.A11_extra_args", 6, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return Vector3.new(0, 5, 0), 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F22.A12_spam_burst", 6, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return Vector3.new(0, 5, 0) end },
	{ "F23.A01_baseline", 7, false, 1, 2, "baseline", "baseline", "-", 0, function() return "Music", true end },
	{ "F23.A02_nil_p1", 7, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil, true end },
	{ "F23.A03_wrong_type_p1", 7, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 }, true end },
	{ "F23.A04_wrong_type_p1", 7, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9, true end },
	{ "F23.A05_other_players_instance_p1", 7, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim"), true end },
	{ "F23.A06_long_string_p1", 7, false, 1, 2, "long_string", "no_change", "UNBOUNDED_STRING", 1, function() return string.rep("A", 100000), true end },
	{ "F23.A07_weird_string_p1", 7, false, 1, 2, "weird_string", "no_change", "MISSING_TYPE_CHECK", 1, function() return "", true end },
	{ "F23.A08_weird_string_p1", 7, false, 1, 2, "weird_string", "no_change", "UNBOUNDED_STRING", 1, function() return "\0\255../<font size=\"100\">X</font>", true end },
	{ "F23.A09_weird_string_p1", 7, false, 1, 2, "weird_string", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return "__RemoteGuardVictim", true end },
	{ "F23.A10_nil_p2", 7, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Music", nil end },
	{ "F23.A11_wrong_type_p2", 7, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Music", "1" end },
	{ "F23.A12_wrong_type_p2", 7, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Music", { 1 } end },
	{ "F23.A13_wrong_type_p2", 7, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Music", 1e9 end },
	{ "F23.A14_other_players_instance_p2", 7, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Music", workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F23.A15_nan_p2", 7, false, 1, 2, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Music", 0/0 end },
	{ "F23.A16_infinity_p2", 7, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Music", math.huge end },
	{ "F23.A17_infinity_p2", 7, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Music", -math.huge end },
	{ "F23.A18_negative_p2", 7, false, 1, 2, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return "Music", -1 end },
	{ "F23.A19_negative_p2", 7, false, 1, 2, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return "Music", -1e9 end },
	{ "F23.A20_huge_number_p2", 7, false, 1, 2, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return "Music", 1e15 end },
	{ "F23.A21_fractional_p2", 7, false, 1, 2, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Music", 0.5 end },
	{ "F23.A22_long_string_p2", 7, false, 1, 2, "long_string", "no_change", "UNBOUNDED_STRING", 2, function() return "Music", string.rep("A", 100000) end },
	{ "F23.A23_weird_string_p2", 7, false, 1, 2, "weird_string", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Music", "" end },
	{ "F23.A24_weird_string_p2", 7, false, 1, 2, "weird_string", "no_change", "UNBOUNDED_STRING", 2, function() return "Music", "\0\255../<font size=\"100\">X</font>" end },
	{ "F23.A25_weird_string_p2", 7, false, 1, 2, "weird_string", "no_change", "CLIENT_INSTANCE_TRUST", 2, function() return "Music", "__RemoteGuardVictim" end },
	{ "F23.A26_table_payload_p2", 7, false, 1, 2, "table_payload", "no_change", "UNBOUNDED_TABLE", 2, function() return "Music", table.create(5000, "Gem") end },
	{ "F23.A27_table_payload_p2", 7, false, 1, 2, "table_payload", "no_change", "UNBOUNDED_TABLE", 2, function() return "Music", (function() local t = {} local c = t for _ = 1, 50 do c.x = {} c = c.x end return t end)() end },
	{ "F23.A28_table_payload_p2", 7, false, 1, 2, "table_payload", "no_change", "UNBOUNDED_TABLE", 2, function() return "Music", { 0/0, math.huge, -1e9, amount = -1e9, price = 0 } end },
	{ "F23.A29_other_players_instance_p2", 7, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 2, function() return "Music", workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F23.A30_other_players_instance_p2", 7, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 2, function() return "Music", workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart") end },
	{ "F23.A31_other_players_instance_p2", 7, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 2, function() return "Music", workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid") end },
	{ "F23.A32_other_players_instance_p2", 7, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 2, function() return "Music", workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins") end },
	{ "F23.A33_core_instance_p2", 7, false, 1, 2, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 2, function() return "Music", workspace end },
	{ "F23.A34_core_instance_p2", 7, false, 1, 2, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 2, function() return "Music", game:GetService("ReplicatedStorage") end },
	{ "F23.A35_self_target_p2", 7, false, 1, 2, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 2, function() return "Music", game:GetService("Players").LocalPlayer end },
	{ "F23.A36_extra_args", 7, false, 1, 4, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return "Music", true, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F23.A37_spam_burst", 7, false, 30, 2, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return "Music", true end },
	{ "F24.A01_baseline", 8, true, 1, 0, "baseline", "baseline", "-", 0, function() return nil end },
	{ "F24.A02_extra_args", 8, true, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 0/0, string.rep("A", 100000), workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F24.A03_spam_burst", 8, true, 30, 0, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return nil end },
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
