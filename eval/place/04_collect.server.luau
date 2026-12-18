-- rbx-remote-audit EVAL COLLECT (compact). Run with execute_luau datamodel_type="Server".
-- Attacks that changed nothing are sent as "id|sent|received" tokens; the rest as [id, sent, received, before, after].
-- Save the output as eval/place/results.json and run npm run eval:dynamic (metadata comes from attacks.json).
local HttpService = game:GetService("HttpService")
local v = game:GetService("ServerStorage"):FindFirstChild("__RemoteAuditResults")
if not v then return "{}" end
local data = HttpService:JSONDecode(v.Value)
local quiet, changed = {}, {}
for _, r in data.attacks do
	if next(r.before) == nil and next(r.after) == nil then
		table.insert(quiet, r.id .. "|" .. tostring(r.sent) .. "|" .. tostring(r.received))
	else
		table.insert(changed, { r.id, r.sent, r.received, r.before, r.after })
	end
end
return HttpService:JSONEncode({ quiet = table.concat(quiet, " "), changed = changed })
