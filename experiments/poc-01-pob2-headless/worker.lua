package.path = "./lua/?.lua;./lua/?/init.lua;./?.lua"
package.cpath = "./?.dll"
arg = { [0] = "poc-01-headless" }

local json = require "dkjson"
local stderr = io.stderr
local function log(message)
    stderr:write(tostring(message) .. "\n")
end

print = function(...) log((...)) end
local ok, err = pcall(dofile, "HeadlessWrapper.lua")
if not ok then error(err) end

local active = nil

local function metric(output, name)
    local value = output and output[name]
    if type(value) == "number" then return value end
    return nil
end

local function metrics()
    local output = build.calcsTab.mainOutput or {}
    local activeEffect = build.calcsTab.mainEnv and build.calcsTab.mainEnv.player
        and build.calcsTab.mainEnv.player.mainSkill
        and build.calcsTab.mainEnv.player.mainSkill.activeEffect
    return {
        class_name = build.spec and build.spec.curClassName or nil,
        ascendancy = build.spec and build.spec.curAscendClassName or nil,
        level = build.characterLevel,
        main_skill = activeEffect and activeEffect.grantedEffect and activeEffect.grantedEffect.name
            or nil,
        enemy = build.configTab.input.enemyIsBoss,
        frenzy = metric(output, "FrenzyCharges"),
        required_strength = metric(output, "ReqStr"),
        required_dexterity = metric(output, "ReqDex"),
        required_intelligence = metric(output, "ReqInt"),
        damage = metric(output, "TotalDPS"),
        total_ehp = metric(output, "TotalEHP"),
        life = metric(output, "Life"),
        energy_shield = metric(output, "EnergyShield"),
        armour = metric(output, "Armour"),
        evasion = metric(output, "Evasion"),
        block = metric(output, "BlockChance"),
        fire_resistance = metric(output, "FireResist"),
        cold_resistance = metric(output, "ColdResist"),
        lightning_resistance = metric(output, "LightningResist"),
        chaos_resistance = metric(output, "ChaosResist"),
        strength = metric(output, "Str"),
        dexterity = metric(output, "Dex"),
        intelligence = metric(output, "Int"),
        spirit_unreserved = metric(output, "SpiritUnreserved"),
        mana_unreserved = metric(output, "ManaUnreserved"),
        physical_max_hit = metric(output, "PhysicalMaximumHitTaken"),
        fire_max_hit = metric(output, "FireMaximumHitTaken"),
        cold_max_hit = metric(output, "ColdMaximumHitTaken"),
        lightning_max_hit = metric(output, "LightningMaximumHitTaken"),
        chaos_max_hit = metric(output, "ChaosMaximumHitTaken")
    }
end

local function snapshot()
    local spec, nodes, seen = build.spec, {}, {}
    local function add(node)
        if seen[node.id] then return end
        seen[node.id] = true
        table.insert(nodes, {
            id = node.id, official_id = node.stringId, name = node.name, stats = node.sd,
            x = node.x, y = node.y, links = node.linkedId,
            allocated = spec.allocNodes[node.id] ~= nil,
            allocation_mode = node.allocMode or 0,
            ascendancy_id = node.ascendancyId
        })
    end
    for _, node in pairs(spec.allocNodes) do
        add(node)
        for _, neighbour in ipairs(node.linked) do add(neighbour) end
    end
    local items, set = {}, build.itemsTab.activeItemSet
    for _, slot in ipairs({ "Weapon 1", "Amulet" }) do
        local item = build.itemsTab.items[set[slot].selItemId]
        if item then items[slot] = item.raw end
    end
    return { tree_version = spec.treeVersion, nodes = nodes, weapon_set = set.weaponSet, items = items }
end

local function applyScenario(scenario)
    local input = build.configTab and build.configTab.input
    assert(input, "missing config")
    input.enemyIsBoss = scenario == "pinnacle" and "Pinnacle" or "None"
    input.useFrenzyCharges = true
    input.overrideFrenzyCharges = 3
    build.configTab:BuildModList()
    wipeGlobalCache()
    build.calcsTab:BuildOutput()
end

local function deltas(before, after)
    local result = {}
    for name, value in pairs(after) do
        if type(value) == "number" and type(before[name]) == "number" then
            result[name] = value - before[name]
        end
    end
    return result
end

local function constraintChecks(before, after)
    local checks = {}
    local function add(code, severity, current, required)
        table.insert(checks, { code = code, severity = severity, current = current, required = required })
    end
    if after.spirit_unreserved and after.spirit_unreserved < 0 then
        add("spirit_insufficient", "error", after.spirit_unreserved, 0)
    end
    for _, attr in ipairs({ "strength", "dexterity", "intelligence" }) do
        local required = after["required_" .. attr]
        if required and after[attr] and after[attr] < required then
            add("attribute_insufficient", "error", after[attr], required)
            checks[#checks].attribute = attr
        end
    end
    for _, resistance in ipairs({ "fire_resistance", "cold_resistance", "lightning_resistance" }) do
        if before[resistance] and after[resistance] and after[resistance] < before[resistance] then
            add(resistance .. "_decreased", "warning", after[resistance], before[resistance])
        end
    end
    return checks
end

local function reply(request, status, result, warnings, errors)
    io.write(json.encode({
        request_id = request.request_id,
        status = status,
        result = result or {},
        warnings = warnings or {},
        errors = errors or {},
        engine = { name = "PathOfBuilding-PoE2", version = launch.versionNumber, revision = "3d6df1a6600976d50131baa5698e606f31e51db5" }
    }) .. "\n")
    io.flush()
end

local function handle(request)
    if request.operation == "load_build" then
        if type(request.build_xml) ~= "string" then
            return reply(request, "needs_input", {}, {}, { "build_xml is required" })
        end
        newBuild()
        loadBuildFromXML(request.build_xml, "poc-01")
        applyScenario(request.scenario)
        active = request.build_xml
        return reply(request, "ok", { metrics = metrics(), snapshot = snapshot(), loaded = true })
    elseif request.operation == "calculate" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        applyScenario(request.scenario)
        return reply(request, "ok", { metrics = metrics() })
    elseif request.operation == "compare_item" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        if type(request.item_text) ~= "string" or request.item_text == "" then
            return reply(request, "needs_input", {}, {}, { "item_text is required" })
        end
        applyScenario(request.scenario)
        local before = metrics()
        local success, slot, after = pcall(function()
            local item = new("Item"):Item(request.item_text)
            local itemSlot = item.base and item:GetPrimarySlot()
            if not itemSlot then error("candidate item has no recognised PoE2 slot") end
            if request.slot and request.slot ~= itemSlot then
                error("candidate slot is " .. tostring(itemSlot) .. ", expected " .. tostring(request.slot))
            end
            build.itemsTab:EquipItemInSet(item, build.itemsTab.activeItemSetId)
            build.buildFlag = true
            applyScenario(request.scenario)
            return itemSlot, metrics()
        end)
        newBuild()
        loadBuildFromXML(active, "poc-01")
        applyScenario(request.scenario)
        if not success then
            return reply(request, "failed", {}, {}, { tostring(slot) })
        end
        return reply(request, "ok", {
            slot = slot,
            base_metrics = before,
            variant_metrics = after,
            deltas = deltas(before, after),
            constraint_checks = constraintChecks(before, after),
            restored = true
        })
    elseif request.operation == "restore" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        newBuild()
        loadBuildFromXML(active, "poc-01")
        applyScenario(request.scenario)
        return reply(request, "ok", { metrics = metrics(), restored = true })
    elseif request.operation == "status" then
        return reply(request, "ok", { version = launch.versionNumber, tree = latestTreeVersion })
    end
    return reply(request, "unsupported", {}, {}, { "unsupported operation: " .. tostring(request.operation) })
end

while true do
    local line = io.read("*l")
    if not line then break end
    local request, _, decodeError = json.decode(line)
    if not request then
        reply({}, "failed", {}, {}, { tostring(decodeError) })
    else
        local success, errorMessage = pcall(handle, request)
        if not success then
            reply(request, "failed", {}, {}, { tostring(errorMessage) })
        end
    end
end

return "POE2_WORKER_DONE"
