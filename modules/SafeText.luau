--!strict
--[[
	SafeText (RemoteGuard security module)

	Put this ModuleScript in ServerScriptService.RemoteGuard.SafeText. Server only.
	Roblox requires TextService filtering for any text a player writes that other players can see:
	pet names, signs, nametags, custom chat, bios, guild names. Games that skip it get removed until
	filtering is added. https://create.roblox.com/docs/ui/text-filtering

	local SafeText = require(game:GetService("ServerScriptService").RemoteGuard.SafeText)
	Remotes.NamePet.OnServerEvent:Connect(function(player, name)
		local shown = SafeText.forBroadcast(name, player, 20)
		if not shown then return end -- not a string, too long, or filtering failed
		pet.NameTag.TextLabel.Text = shown
	end)

	Every function returns nil when the text is not a string, is empty or too long, is not valid UTF-8,
	or when filtering fails. Show nothing (or a placeholder) in that case, never the raw text.
	Text you saved earlier must be filtered again when you load it: words get added to the filter.
]]

local TextService = game:GetService("TextService")

local SafeText = {}

--- Longest text accepted when no maxLength is given.
SafeText.MAX_LENGTH = 200

local function userIdOf(from: Player | number): number?
	if typeof(from) == "number" then
		return from
	end
	if typeof(from) == "Instance" and (from :: Instance):IsA("Player") then
		return (from :: Player).UserId
	end
	return nil
end

local function filter(text: unknown, from: Player | number, maxLength: number?): TextFilterResult?
	if typeof(text) ~= "string" then
		return nil
	end
	local s = text :: string
	if #s == 0 or #s > (maxLength or SafeText.MAX_LENGTH) or utf8.len(s) == nil then
		return nil
	end
	local userId = userIdOf(from)
	if not userId then
		return nil
	end
	local ok, result = pcall(TextService.FilterStringAsync, TextService, s, userId)
	if not ok then
		return nil
	end
	return result
end

--- Text that everyone in the server may see (signs, pet names, nametags). Not for chat messages.
function SafeText.forBroadcast(text: unknown, from: Player | number, maxLength: number?): string?
	local result = filter(text, from, maxLength)
	if not result then
		return nil
	end
	local ok, shown = pcall(result.GetNonChatStringForBroadcastAsync, result)
	return if ok then shown else nil
end

--- Text shown to one specific player (filtered for that player's age and settings).
function SafeText.forUser(text: unknown, from: Player | number, toPlayer: Player, maxLength: number?): string?
	local result = filter(text, from, maxLength)
	if not result then
		return nil
	end
	local ok, shown = pcall(result.GetNonChatStringForUserAsync, result, toPlayer.UserId)
	return if ok then shown else nil
end

return SafeText
