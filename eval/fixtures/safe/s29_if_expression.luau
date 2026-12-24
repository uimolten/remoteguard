-- @remote Report
-- @kind Event
-- @baseline "x"
-- An if-expression has no `end`: the code after this handler must not count as part of it.
local reports = {}
local remote = Instance.new("RemoteEvent")
local function onReport(player, kind)
	local label = if kind == "bug" then "Bug" elseif kind == "idea" then "Idea" else "Other"
	if os.clock() - (reports[player] or 0) < 5 then return end
	reports[player] = os.clock()
	print(player.Name, if label then label else "none")
end
local function setup(folder)
	local kind = Instance.new("Folder")
	kind.Name = "Reports"
	kind.Parent = folder
	remote.Parent = folder
end
setup(game.ReplicatedStorage)
remote.Name = "Report"
game.ReplicatedStorage.Reports.Report.OnServerEvent:Connect(onReport)
