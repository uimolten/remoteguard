-- @remote Dispatch
-- @kind Function
-- @expect CLIENT_CHOSEN_MEMBER
-- @baseline "QuestManager", "Start"
local ServerScriptService = game:GetService("ServerScriptService")
local QuestManager = require(ServerScriptService.QuestManager)

game.ReplicatedStorage.Dispatch.OnServerInvoke = function(client, action, ...)
	if type(action) ~= "string" then
		return
	end
	local handler = QuestManager[action]
	if handler then
		return handler(client, ...)
	end
end
