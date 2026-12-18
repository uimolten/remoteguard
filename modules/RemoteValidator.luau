--!strict
--[[
	RemoteValidator (RemoteGuard security module)

	Put this ModuleScript in ServerScriptService.RemoteGuard.RemoteValidator.
	Every function returns true only for values a server should accept from a client.
	Treat anything a client sends as hostile: types, NaN, infinities, huge strings,
	huge or nested tables and other players' Instances are all rejected here.

	local RemoteValidator = require(game:GetService("ServerScriptService").RemoteGuard.RemoteValidator)
	if not RemoteValidator.number(amount, 1, 100, true) then return end
]]

local RemoteValidator = {}

local function finite(x: number): boolean
	return x == x and x ~= math.huge and x ~= -math.huge
end

--- A real, finite number in [min, max]. Rejects NaN and +-inf. `integer` also rejects fractions.
function RemoteValidator.number(value: any, min: number, max: number, integer: boolean?): boolean
	if typeof(value) ~= "number" or not finite(value) then
		return false
	end
	if value < min or value > max then
		return false
	end
	if integer and value % 1 ~= 0 then
		return false
	end
	return true
end

--- A string of at most `maxLength` bytes (and valid UTF-8). Filter it with TextService before showing it to others.
function RemoteValidator.string(value: any, maxLength: number): boolean
	if typeof(value) ~= "string" or #value > maxLength then
		return false
	end
	return utf8.len(value) ~= nil
end

--- A boolean (not just "truthy").
function RemoteValidator.boolean(value: any): boolean
	return typeof(value) == "boolean"
end

--- One of the keys of a server-side table, e.g. RemoteValidator.oneOf(itemId, PRICES).
function RemoteValidator.oneOf(value: any, allowed: { [any]: any }): boolean
	local t = typeof(value)
	if t ~= "string" and t ~= "number" then
		return false
	end
	if t == "number" and not finite(value) then
		return false
	end
	return allowed[value] ~= nil
end

--- A finite Vector3 with Magnitude <= maxMagnitude (no NaN components).
function RemoteValidator.vector3(value: any, maxMagnitude: number): boolean
	if typeof(value) ~= "Vector3" then
		return false
	end
	if not (finite(value.X) and finite(value.Y) and finite(value.Z)) then
		return false
	end
	return value.Magnitude <= maxMagnitude
end

--- A finite direction of length 1 (rejects the zero vector, whose .Unit is NaN).
function RemoteValidator.unitVector(value: any): boolean
	if typeof(value) ~= "Vector3" then
		return false
	end
	if not (finite(value.X) and finite(value.Y) and finite(value.Z)) then
		return false
	end
	return math.abs(value.Magnitude - 1) <= 0.01
end

--- A finite CFrame (no NaN position).
function RemoteValidator.cframe(value: any): boolean
	if typeof(value) ~= "CFrame" then
		return false
	end
	local p = value.Position
	return finite(p.X) and finite(p.Y) and finite(p.Z)
end

--- An Instance of the given class (IsA), still in the game.
function RemoteValidator.instance(value: any, className: string): boolean
	if typeof(value) ~= "Instance" then
		return false
	end
	return value:IsA(className) and value.Parent ~= nil
end

--- An Instance whose OwnerUserId attribute (on it or an ancestor model) is the player's UserId.
function RemoteValidator.ownedBy(value: any, player: Player): boolean
	if typeof(value) ~= "Instance" then
		return false
	end
	local node: Instance? = value
	while node and node ~= game do
		local owner = node:GetAttribute("OwnerUserId")
		if owner ~= nil then
			return owner == player.UserId
		end
		node = node.Parent
	end
	return false
end

--- An Instance (BasePart or Model) within `maxDistance` studs of the player's character.
function RemoteValidator.near(value: any, player: Player, maxDistance: number): boolean
	if typeof(value) ~= "Instance" then
		return false
	end
	local character = player.Character
	local root = character and character:FindFirstChild("HumanoidRootPart")
	if not root then
		return false
	end
	local position
	if value:IsA("BasePart") then
		position = value.Position
	elseif value:IsA("Model") then
		position = value:GetPivot().Position
	else
		return false
	end
	return (position - (root :: BasePart).Position).Magnitude <= maxDistance
end

--- A character (Model with a Humanoid, or a part of one) that is not the player's own and is within `maxDistance` studs.
--- Use for hit/damage/target remotes.
function RemoteValidator.canTarget(value: any, player: Player, maxDistance: number): boolean
	if typeof(value) ~= "Instance" then
		return false
	end
	local model = if value:IsA("Model") then value else value:FindFirstAncestorOfClass("Model")
	if not model or not model:FindFirstChildOfClass("Humanoid") then
		return false
	end
	if model == player.Character then
		return false
	end
	return RemoteValidator.near(model, player, maxDistance)
end

--- Copies only the keys listed in `schema` whose values have the expected type, e.g.
--- RemoteValidator.record(settings, { music = "boolean", volume = "number" }).
--- Returns nil if `value` is not a table. Numbers must be finite and strings at most 200 bytes.
function RemoteValidator.record(value: any, schema: { [string]: string }): { [string]: any }?
	if typeof(value) ~= "table" then
		return nil
	end
	local out = {}
	for key, expected in schema do
		local v = value[key]
		if typeof(v) == expected then
			if expected == "number" and not finite(v) then
				continue
			end
			if expected == "string" and #v > 200 then
				continue
			end
			out[key] = v
		end
	end
	return out
end

--- A plain array with at most `maxEntries` entries and no nested tables.
function RemoteValidator.array(value: any, maxEntries: number): boolean
	if typeof(value) ~= "table" then
		return false
	end
	local count = 0
	for key, item in value do
		count += 1
		if count > maxEntries or typeof(key) ~= "number" or typeof(item) == "table" then
			return false
		end
	end
	return count == #value
end

--- Removes duplicate entries from an array (returns a new array).
function RemoteValidator.unique(values: { any }): { any }
	local seen, out = {}, {}
	for _, v in values do
		if not seen[v] then
			seen[v] = true
			table.insert(out, v)
		end
	end
	return out
end

return RemoteValidator
