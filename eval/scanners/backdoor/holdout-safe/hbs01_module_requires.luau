-- @path ServerScriptService.Main
-- @class Script
-- @expect
-- Held-out v2 safe: ordinary requires by path and a short string.char use.
local ServerScriptService = game:GetService("ServerScriptService")
local Config = require(ServerScriptService.Modules.Config)
local Rounds = require(script.Parent.Modules.Rounds)
local SEP = string.char(31)

Rounds.start(Config.RoundLength)
print("Server ready" .. SEP .. tostring(Config.RoundLength))
