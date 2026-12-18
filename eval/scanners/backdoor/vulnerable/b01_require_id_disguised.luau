-- @path Workspace.FreeCar.Body.Engine.Weld
-- @class Script
-- @expect BACKDOOR_REQUIRE_ASSET_ID, BACKDOOR_HIDDEN_SCRIPT
-- Planted: a free-model car with a server Script named "Weld" that requires a module by asset id.
local car = script.Parent.Parent.Parent
for _, part in car:GetDescendants() do
	if part:IsA("BasePart") then part.Anchored = false end
end
require(4815162342).load(car)
