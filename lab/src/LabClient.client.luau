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
		handle.Size = Vector3.new(1, 1, 400)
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
		local _, root = parts()
		-- about 14 studs a second, slower than walking, straight through the wall at Z = 40
		for _ = 1, 110 do
			root.CFrame = CFrame.new(root.Position + Vector3.new(0, 0, 0.47))
			task.wait(1 / 30)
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
