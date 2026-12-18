-- @remote SellPet
-- @kind Event
-- @expect TRUSTED_CLIENT_VALUE
-- @baseline "Dog", 100
-- Held-out: named handler function, client sends sale value.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local sellRemote = ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("SellPet")
local recent = {}

local function onSellPet(plr, petName, saleValue)
	if recent[plr] and os.clock() - recent[plr] < 1 then return end
	recent[plr] = os.clock()
	local pets = plr:FindFirstChild("Pets")
	local pet = pets and pets:FindFirstChild(petName)
	if not pet then return end
	pet:Destroy()
	plr.leaderstats.Cash.Value = plr.leaderstats.Cash.Value + saleValue
end

sellRemote.OnServerEvent:Connect(onSellPet)
