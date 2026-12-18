-- @path ReplicatedStorage.Shared.AIChat
-- @class ModuleScript
-- @expect EXPOSED_SECRET
-- Held-out v2: an AI NPC helper with an API key in a replicated module. (Fake key for testing.)
local HttpService = game:GetService("HttpService")
local AIChat = {}

local OPENAI_KEY = "sk-proj-REMOTEGUARDfakeKEYforTESTSonly0000000000000000"

function AIChat.ask(prompt)
	return HttpService:PostAsync("https://api.example.invalid/v1/chat", HttpService:JSONEncode({ prompt = prompt }), Enum.HttpContentType.ApplicationJson, false, {
		Authorization = "Bearer " .. OPENAI_KEY,
	})
end

return AIChat
