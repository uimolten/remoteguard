-- @path ServerScriptService.Loader
-- @class Script
-- @expect BACKDOOR_INSERT_ASSET
-- Planted: pulls a model from the website at runtime.
local InsertService = game:GetService("InsertService")
local model = InsertService:LoadAsset(1122334455)
model.Parent = workspace
