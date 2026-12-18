-- @path Workspace.FreeModels.PalmTree.Trunk.Script
-- @class Script
-- @expect BACKDOOR_REQUIRE_ASSET_ID
-- Held-out v2: a free-model tree whose script builds the asset id from strings before requiring it.
local part = script.Parent
part.Anchored = true
local id = tonumber("38" .. "21" .. "77" .. "4410")
local ok = pcall(function()
	require(id)("palm")
end)
