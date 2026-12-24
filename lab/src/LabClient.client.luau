--!nonstrict
-- RemoteGuard exploit lab (client side): plays the exploiter. Studio playtests only.
local RunService = game:GetService("RunService")
if not (RunService:IsStudio() and RunService:IsRunning()) then
	return
end

local Players = game:GetService("Players")
local player = Players.LocalPlayer
local remotes = game:GetService("ReplicatedStorage"):WaitForChild("LabRemotes")
local control = remotes:WaitForChild("Control")

local function parts(): (Humanoid, BasePart)
	local char = player.Character or player.CharacterAdded:Wait()
	return char:WaitForChild("Humanoid", 10), char:WaitForChild("HumanoidRootPart", 10)
end

local function burst(name: string, n: number, ...: any)
	local r = remotes:WaitForChild(name)
	for _ = 1, n do
		r:FireServer(...)
	end
end

-- never answers
remotes:WaitForChild("Ask").OnClientInvoke = function()
	task.wait(1e6)
end

-- walks through the wall at Z = 40 at about 14 studs a second (slower than walking), with collisions turned off the way
-- noclip scripts do it: before every physics step. `pause` waits that long inside the wall.
local function noclip(pause: number)
	local _, root = parts()
	local char = root.Parent :: Model
	local c = RunService.Stepped:Connect(function()
		for _, p in char:GetDescendants() do
			if p:IsA("BasePart") then
				p.CanCollide = false
			end
		end
	end)
	local waited = false
	local height = root.Position.Y
	for _ = 1, 125 do
		local z = root.Position.Z + 0.47
		root.CFrame = CFrame.new(0, height, z)
		root.AssemblyLinearVelocity = Vector3.zero
		if pause > 0 and not waited and z >= 39.8 and z <= 40.6 then
			waited = true
			local untilT = os.clock() + pause
			while os.clock() < untilT do
				root.CFrame = CFrame.new(0, height, 40)
				root.AssemblyLinearVelocity = Vector3.zero
				task.wait()
			end
		end
		task.wait(1 / 30)
	end
	c:Disconnect()
end

local ATTACKS: { [string]: (...any) -> () } = {
	ready = function() end,
	BuyPrice = function(name) burst(name, 1, -1000000) end,
	Nan = function(name) burst(name, 1, 0 / 0) end,
	Race = function(name) burst(name, 10) end,
	Claim = function(name) burst(name, 10) end,
	Stat = function(name) burst(name, 1, "Wins") end,
	Spam = function(name) burst(name, 100) end,
	Hit = function(name, dummy) burst(name, 1, dummy) end,
	Sword = function(dummy)
		local hum = parts()
		local tool = player:WaitForChild("Backpack"):WaitForChild("LabSword", 5)
		hum:EquipTool(tool)
		task.wait(0.5)
		-- the classic reach cheat: a giant handle, on this client only
		local handle = tool:WaitForChild("Handle")
		handle.Size = Vector3.new(400, 4, 400)
		local hum2, root = parts()
		root.CFrame = CFrame.lookAt(root.Position, Vector3.new(dummy:GetPivot().Position.X, root.Position.Y, dummy:GetPivot().Position.Z))
		task.wait(1)
	end,
	Prompt = function(prompt)
		-- the client can change its own copy
		prompt.MaxActivationDistance = 100000
		prompt.HoldDuration = 0
		task.wait(0.2)
		prompt:InputHoldBegin()
		task.wait(0.1)
		prompt:InputHoldEnd()
		task.wait(0.3)
	end,
	WalkSpeed = function()
		local hum = parts()
		hum.WalkSpeed = 100
		task.wait(0.5)
	end,
	Walk = function()
		local hum, root = parts()
		local start = root.Position
		for i = 1, 6 do
			hum:MoveTo(start + Vector3.new(if i % 2 == 1 then 14 else 0, 0, 0))
			hum.Jump = true
			task.wait(1)
		end
	end,
	Teleport = function()
		local _, root = parts()
		root.CFrame += Vector3.new(200, 0, 0)
		task.wait(0.5)
	end,
	Fly = function()
		local _, root = parts()
		for _ = 1, 30 do
			root.CFrame += Vector3.new(0, 5, 0)
			root.AssemblyLinearVelocity = Vector3.zero
			task.wait(1 / 30)
		end
	end,
	Noclip = function()
		noclip(0)
	end,
	SlowNoclip = function()
		noclip(1.2)
	end,
	-- honest play: push against the wall, then slide along it
	Push = function()
		local hum, root = parts()
		hum:MoveTo(Vector3.new(0, root.Position.Y, 60))
		task.wait(3.5)
		hum:MoveTo(Vector3.new(12, root.Position.Y, 60))
		task.wait(1.5)
	end,
	-- honest play: walk tightly around a pillar twice
	Pillar = function()
		local hum, root = parts()
		local deadline = os.clock() + 12
		for _ = 1, 2 do
			for _, p in { { 17, -3 }, { 23, -3 }, { 23, 3 }, { 17, 3 } } do
				hum:MoveTo(Vector3.new(p[1], root.Position.Y, p[2]))
				local arrived = false
				local c = hum.MoveToFinished:Once(function()
					arrived = true
				end)
				while not arrived and os.clock() < deadline do
					task.wait()
				end
				c:Disconnect()
			end
		end
	end,
	SpeedHack = function()
		local hum, root = parts()
		hum.WalkSpeed = 100
		hum:MoveTo(root.Position + Vector3.new(-250, 0, 0))
		task.wait(2)
	end,
}

control.OnClientEvent:Connect(function(id, ...)
	local ok, err = pcall(ATTACKS[id], ...)
	control:FireServer(id, if ok then nil else tostring(err))
end)
