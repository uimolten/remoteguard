-- @path ServerScriptService.CodeService
-- @expect CHECK_THEN_WAIT
local CODES = { LAUNCH = 500 }
local CodeService = { used = {} }
local store = game:GetService("DataStoreService"):GetDataStore("UsedCodes")

function CodeService.redeem(plr, code)
	local reward = CODES[code]
	if not reward then return "invalid" end
	local key = plr.UserId .. "_" .. code
	if CodeService.used[key] then
		return "already used"
	end
	pcall(function()
		store:SetAsync(key, true)
	end)
	CodeService.used[key] = true
	plr.leaderstats.Cash.Value += reward
	return "ok"
end
return CodeService
