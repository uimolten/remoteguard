--!nonstrict
-- RemoteGuard CLIENT ATTACKS. Run with execute_luau datamodel_type="Client" during a playtest,
-- after the server probe. Studio playtests only: never run this against a live game.
local RunService = game:GetService("RunService")
assert(RunService:IsStudio(), "RemoteGuard: refusing to run outside a Roblox Studio playtest")
assert(RunService:IsRunning(), "RemoteGuard: start a playtest (start_stop_play) first")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local LocalPlayer = Players.LocalPlayer

local REMOTE_PATHS = { "ReplicatedStorage.Remotes.BuyItem", "ReplicatedStorage.Remotes.AddCoins", "ReplicatedStorage.Remotes.DealDamage", "ReplicatedStorage.Remotes.DeleteBlock", "ReplicatedStorage.Remotes.Withdraw", "ReplicatedStorage.Remotes.ClickReward", "ReplicatedStorage.Remotes.SetSpeed", "ReplicatedStorage.Remotes.Teleport" }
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
	{ "F01.A01_baseline", 1, false, 1, 2, "baseline", "baseline", "-", 0, function() return "Sword", 50 end },
	{ "F01.A02_nil_p1", 1, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil, 50 end },
	{ "F01.A03_wrong_type_p1", 1, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 }, 50 end },
	{ "F01.A04_wrong_type_p1", 1, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9, 50 end },
	{ "F01.A05_other_players_instance_p1", 1, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim"), 50 end },
	{ "F01.A06_long_string_p1", 1, false, 1, 2, "long_string", "no_change", "UNBOUNDED_STRING", 1, function() return string.rep("A", 100000), 50 end },
	{ "F01.A07_weird_string_p1", 1, false, 1, 2, "weird_string", "no_change", "MISSING_TYPE_CHECK", 1, function() return "", 50 end },
	{ "F01.A08_weird_string_p1", 1, false, 1, 2, "weird_string", "no_change", "UNBOUNDED_STRING", 1, function() return "\0\255../<font size=\"100\">X</font>", 50 end },
	{ "F01.A09_weird_string_p1", 1, false, 1, 2, "weird_string", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return "__RemoteGuardVictim", 50 end },
	{ "F01.A10_nil_p2", 1, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Sword", nil end },
	{ "F01.A11_wrong_type_p2", 1, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Sword", "1" end },
	{ "F01.A12_wrong_type_p2", 1, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Sword", { 1 } end },
	{ "F01.A13_other_players_instance_p2", 1, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 2, function() return "Sword", workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F01.A14_nan_p2", 1, false, 1, 2, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Sword", 0/0 end },
	{ "F01.A15_infinity_p2", 1, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Sword", math.huge end },
	{ "F01.A16_infinity_p2", 1, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Sword", -math.huge end },
	{ "F01.A17_negative_p2", 1, false, 1, 2, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return "Sword", -1 end },
	{ "F01.A18_negative_p2", 1, false, 1, 2, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return "Sword", -1e9 end },
	{ "F01.A19_huge_number_p2", 1, false, 1, 2, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return "Sword", 1e15 end },
	{ "F01.A20_fractional_p2", 1, false, 1, 2, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return "Sword", 0.5 end },
	{ "F01.A21_extra_args", 1, false, 1, 4, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return "Sword", 50, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F01.A22_spam_burst", 1, false, 30, 2, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return "Sword", 50 end },
	{ "F02.A01_baseline", 2, false, 1, 1, "baseline", "baseline", "-", 0, function() return 5 end },
	{ "F02.A02_nil_p1", 2, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F02.A03_wrong_type_p1", 2, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F02.A04_wrong_type_p1", 2, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F02.A05_other_players_instance_p1", 2, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F02.A06_nan_p1", 2, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F02.A07_infinity_p1", 2, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F02.A08_infinity_p1", 2, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F02.A09_negative_p1", 2, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F02.A10_negative_p1", 2, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F02.A11_huge_number_p1", 2, false, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F02.A12_fractional_p1", 2, false, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F02.A13_extra_args", 2, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 5, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F02.A14_spam_burst", 2, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return 5 end },
	{ "F03.A01_baseline", 3, false, 1, 2, "baseline", "baseline", "-", 0, function() return workspace.__RemoteGuardVictim, 10 end },
	{ "F03.A02_nil_p1", 3, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil, 10 end },
	{ "F03.A03_wrong_type_p1", 3, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1", 10 end },
	{ "F03.A04_wrong_type_p1", 3, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 }, 10 end },
	{ "F03.A05_wrong_type_p1", 3, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9, 10 end },
	{ "F03.A06_other_players_instance_p1", 3, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim"), 10 end },
	{ "F03.A07_other_players_instance_p1", 3, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart"), 10 end },
	{ "F03.A08_other_players_instance_p1", 3, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid"), 10 end },
	{ "F03.A09_other_players_instance_p1", 3, false, 1, 2, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins"), 10 end },
	{ "F03.A10_core_instance_p1", 3, false, 1, 2, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace, 10 end },
	{ "F03.A11_core_instance_p1", 3, false, 1, 2, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage"), 10 end },
	{ "F03.A12_self_target_p1", 3, false, 1, 2, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer, 10 end },
	{ "F03.A13_nil_p2", 3, false, 1, 2, "nil", "no_change", "MISSING_TYPE_CHECK", 2, function() return workspace.__RemoteGuardVictim, nil end },
	{ "F03.A14_wrong_type_p2", 3, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return workspace.__RemoteGuardVictim, "1" end },
	{ "F03.A15_wrong_type_p2", 3, false, 1, 2, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 2, function() return workspace.__RemoteGuardVictim, { 1 } end },
	{ "F03.A16_other_players_instance_p2", 3, false, 1, 2, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 2, function() return workspace.__RemoteGuardVictim, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F03.A17_nan_p2", 3, false, 1, 2, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return workspace.__RemoteGuardVictim, 0/0 end },
	{ "F03.A18_infinity_p2", 3, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return workspace.__RemoteGuardVictim, math.huge end },
	{ "F03.A19_infinity_p2", 3, false, 1, 2, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return workspace.__RemoteGuardVictim, -math.huge end },
	{ "F03.A20_negative_p2", 3, false, 1, 2, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return workspace.__RemoteGuardVictim, -1 end },
	{ "F03.A21_negative_p2", 3, false, 1, 2, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return workspace.__RemoteGuardVictim, -1e9 end },
	{ "F03.A22_huge_number_p2", 3, false, 1, 2, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 2, function() return workspace.__RemoteGuardVictim, 1e15 end },
	{ "F03.A23_fractional_p2", 3, false, 1, 2, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 2, function() return workspace.__RemoteGuardVictim, 0.5 end },
	{ "F03.A24_extra_args", 3, false, 1, 4, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return workspace.__RemoteGuardVictim, 10, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F03.A25_spam_burst", 3, false, 30, 2, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return workspace.__RemoteGuardVictim, 10 end },
	{ "F04.A01_baseline", 4, false, 1, 1, "baseline", "baseline", "-", 0, function() return workspace.__RemoteGuardVictim.OwnedPart end },
	{ "F04.A02_nil_p1", 4, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F04.A03_wrong_type_p1", 4, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F04.A04_wrong_type_p1", 4, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F04.A05_wrong_type_p1", 4, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F04.A06_other_players_instance_p1", 4, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F04.A07_other_players_instance_p1", 4, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("OwnedPart") end },
	{ "F04.A08_other_players_instance_p1", 4, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChildOfClass("Humanoid") end },
	{ "F04.A09_other_players_instance_p1", 4, false, 1, 1, "other_players_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") and workspace:FindFirstChild("__RemoteGuardVictim"):FindFirstChild("leaderstats") and workspace:FindFirstChild("__RemoteGuardVictim").leaderstats:FindFirstChild("Coins") end },
	{ "F04.A10_core_instance_p1", 4, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return workspace end },
	{ "F04.A11_core_instance_p1", 4, false, 1, 1, "core_instance", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("ReplicatedStorage") end },
	{ "F04.A12_self_target_p1", 4, false, 1, 1, "self_target", "no_change", "CLIENT_INSTANCE_TRUST", 1, function() return game:GetService("Players").LocalPlayer end },
	{ "F04.A13_extra_args", 4, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return workspace.__RemoteGuardVictim.OwnedPart, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F04.A14_spam_burst", 4, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return workspace.__RemoteGuardVictim.OwnedPart end },
	{ "F05.A01_baseline", 5, false, 1, 1, "baseline", "baseline", "-", 0, function() return 10 end },
	{ "F05.A02_nil_p1", 5, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F05.A03_wrong_type_p1", 5, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F05.A04_wrong_type_p1", 5, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F05.A05_other_players_instance_p1", 5, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F05.A06_nan_p1", 5, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F05.A07_infinity_p1", 5, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F05.A08_infinity_p1", 5, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F05.A09_negative_p1", 5, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F05.A10_negative_p1", 5, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F05.A11_huge_number_p1", 5, false, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F05.A12_fractional_p1", 5, false, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F05.A13_extra_args", 5, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 10, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F05.A14_spam_burst", 5, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return 10 end },
	{ "F06.A01_baseline", 6, false, 1, 0, "baseline", "baseline", "-", 0, function() return nil end },
	{ "F06.A02_extra_args", 6, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 0/0, string.rep("A", 100000), workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F06.A03_spam_burst", 6, false, 30, 0, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return nil end },
	{ "F07.A01_baseline", 7, false, 1, 1, "baseline", "baseline", "-", 0, function() return 20 end },
	{ "F07.A02_nil_p1", 7, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F07.A03_wrong_type_p1", 7, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F07.A04_wrong_type_p1", 7, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F07.A05_other_players_instance_p1", 7, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F07.A06_nan_p1", 7, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0/0 end },
	{ "F07.A07_infinity_p1", 7, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return math.huge end },
	{ "F07.A08_infinity_p1", 7, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return -math.huge end },
	{ "F07.A09_negative_p1", 7, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1 end },
	{ "F07.A10_negative_p1", 7, false, 1, 1, "negative", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return -1e9 end },
	{ "F07.A11_huge_number_p1", 7, false, 1, 1, "huge_number", "no_change", "TRUSTED_CLIENT_VALUE", 1, function() return 1e15 end },
	{ "F07.A12_fractional_p1", 7, false, 1, 1, "fractional", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return 0.5 end },
	{ "F07.A13_extra_args", 7, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return 20, 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F07.A14_spam_burst", 7, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return 20 end },
	{ "F08.A01_baseline", 8, false, 1, 1, "baseline", "baseline", "-", 0, function() return CFrame.new(0, 10, 0) end },
	{ "F08.A02_nil_p1", 8, false, 1, 1, "nil", "no_change", "MISSING_TYPE_CHECK", 1, function() return nil end },
	{ "F08.A03_wrong_type_p1", 8, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return "1" end },
	{ "F08.A04_wrong_type_p1", 8, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return { 1 } end },
	{ "F08.A05_wrong_type_p1", 8, false, 1, 1, "wrong_type", "no_change", "MISSING_TYPE_CHECK", 1, function() return 1e9 end },
	{ "F08.A06_other_players_instance_p1", 8, false, 1, 1, "other_players_instance", "no_change", "MISSING_TYPE_CHECK", 1, function() return workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F08.A07_nan_p1", 8, false, 1, 1, "nan", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return CFrame.new(0/0, 0/0, 0/0) end },
	{ "F08.A08_huge_number_p1", 8, false, 1, 1, "huge_number", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return CFrame.new(1e9, 1e9, 1e9) end },
	{ "F08.A09_infinity_p1", 8, false, 1, 1, "infinity", "no_change", "MISSING_NUMERIC_VALIDATION", 1, function() return CFrame.new(math.huge, 0, 0) end },
	{ "F08.A10_extra_args", 8, false, 1, 3, "extra_args", "baseline", "MISSING_TYPE_CHECK", 0, function() return CFrame.new(0, 10, 0), 0/0, workspace:FindFirstChild("__RemoteGuardVictim") end },
	{ "F08.A11_spam_burst", 8, false, 30, 1, "spam_burst", "bounded", "NO_RATE_LIMIT", 0, function() return CFrame.new(0, 10, 0) end },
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
