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
local baseMainSocketGroup = nil

local function selectMainSkillForWeaponSet(targetSet)
    local skillsTab = build.skillsTab
    if not skillsTab or not skillsTab.socketGroupList then return end
    local baseIdx = baseMainSocketGroup or build.mainSocketGroup or 1
    local baseGroup = skillsTab.socketGroupList[baseIdx]
    local key = "set" .. tostring(targetSet)
    if baseGroup and baseGroup.enabled ~= false and baseGroup[key] ~= false then
        build.mainSocketGroup = baseIdx
        return
    end
    -- Prefer a dedicated enabled active skill bound to targetSet, then any enabled active skill usable in targetSet.
    local fallbackIdx = nil
    for idx, group in ipairs(skillsTab.socketGroupList) do
        if group.enabled ~= false and group[key] ~= false and group.gemList and #group.gemList > 0 then
            local hasActive = false
            for _, gem in ipairs(group.gemList) do
                local ge = gem.grantedEffect
                local isSup = (ge and ge.support == true)
                    or (gem.gemData and gem.gemData.grantedEffect and gem.gemData.grantedEffect.support == true)
                    or false
                if gem.enabled ~= false and not isSup then
                    hasActive = true
                    break
                end
            end
            if hasActive then
                local otherKey = targetSet == 2 and "set1" or "set2"
                if group[otherKey] == false then
                    build.mainSocketGroup = idx
                    return
                end
                if not fallbackIdx then fallbackIdx = idx end
            end
        end
    end
    if fallbackIdx then
        build.mainSocketGroup = fallbackIdx
    end
end

local function metric(output, name)
    local value = output and output[name]
    if type(value) == "number" then return value end
    return nil
end

local function extractSkillOffence(output)
    if not output then return nil end
    local mainSkill = build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.player
        and build.calcsTab.mainEnv.player.mainSkill
    local skillFlags = mainSkill and mainSkill.skillFlags or {}
    local skillData = mainSkill and mainSkill.skillData or {}
    local showAverage = (skillFlags.showAverage == true) or (skillData.showAverage == true)

    local totalDps = metric(output, "TotalDPS")
    local combinedDps = metric(output, "CombinedDPS")
    local dotDps = metric(output, "TotalDotDPS")
    local avgDmg = metric(output, "AverageDamage")
    local avgHit = metric(output, "AverageHit")
    local speed = metric(output, "Speed")
    local timeSec = metric(output, "Time")
    local cooldown = metric(output, "Cooldown")
    local hitChance = metric(output, "HitChance")
    local critChance = metric(output, "CritChance")
    local critMult = metric(output, "CritMultiplier")
    local critBonusPct = (critMult and critMult > 0) and ((critMult - 1) * 100) or nil

    local dmgTypes = {}
    local preMitHit = 0
    local hasPreMit = false
    local dmgSrc = output
    if not (metric(output, "PhysicalMax") or metric(output, "FireMax") or metric(output, "ColdMax")
        or metric(output, "LightningMax") or metric(output, "ChaosMax")) then
        if type(output.MainHand) == "table" and (metric(output.MainHand, "TotalMax") or metric(output.MainHand, "PhysicalMax")
            or metric(output.MainHand, "FireMax") or metric(output.MainHand, "ColdMax")
            or metric(output.MainHand, "LightningMax") or metric(output.MainHand, "ChaosMax")) then
            dmgSrc = output.MainHand
        elseif type(output.OffHand) == "table" and (metric(output.OffHand, "TotalMax") or metric(output.OffHand, "PhysicalMax")) then
            dmgSrc = output.OffHand
        end
    end
    for _, dt in ipairs({ "Physical", "Fire", "Cold", "Lightning", "Chaos" }) do
        local lo = metric(dmgSrc, dt .. "Min")
        local hi = metric(dmgSrc, dt .. "Max")
        if (lo and lo > 0) or (hi and hi > 0) then
            dmgTypes[string.lower(dt)] = { lo or 0, hi or 0 }
        end
        local stored = metric(output, dt .. "StoredCombinedAvg") or metric(dmgSrc, dt .. "StoredCombinedAvg")
        if stored and stored > 0 then
            preMitHit = preMitHit + stored
            hasPreMit = true
        end
    end

    local dotBreakdown = {}
    local bleed = metric(output, "TotalBleedDPS") or metric(output, "BleedDPS")
    local ignite = metric(output, "TotalIgniteDPS") or metric(output, "IgniteDPS")
    local poison = metric(output, "TotalPoisonDPS") or metric(output, "PoisonDPS")
    local baseDot = metric(output, "TotalDot")
    if bleed and bleed > 0 then dotBreakdown.bleed = bleed end
    if ignite and ignite > 0 then dotBreakdown.ignite = ignite end
    if poison and poison > 0 then dotBreakdown.poison = poison end
    if baseDot and baseDot > 0 then dotBreakdown.dot = baseDot end

    local preMitAvg = hasPreMit and (preMitHit * ((hitChance or 100) / 100)) or nil
    local dpsMult = metric(output, "DpsMultiplier") or 1
    local preMitDps = (preMitAvg and speed and speed > 0) and (preMitAvg * speed * dpsMult) or nil

    return {
        total_dps = totalDps,
        combined_dps = combinedDps,
        dot_dps = dotDps,
        average_damage = avgDmg,
        average_hit = avgHit,
        speed = speed,
        time = timeSec,
        cooldown = cooldown,
        hit_chance = hitChance,
        crit_chance = critChance,
        crit_multiplier = critMult,
        crit_bonus_pct = critBonusPct,
        mana_cost = metric(output, "ManaCost"),
        life_cost = metric(output, "LifeCost"),
        show_average = showAverage,
        damage_types = dmgTypes,
        dot_breakdown = dotBreakdown,
        pre_mitigation_avg_hit = preMitAvg,
        pre_mitigation_dps = preMitDps,
    }
end

local function extractMinionMetrics(output)
    local env = build.calcsTab and build.calcsTab.mainEnv
    local minion = env and env.minion
    local minionOut = (minion and minion.output) or (output and output.Minion)
    if not minion and not minionOut then return nil end
    local limit = nil
    if minion and minion.minionData and minion.minionData.limit then
        limit = metric(output, minion.minionData.limit)
    end
    if not limit then
        limit = metric(output, "ActiveMinionLimit")
    end
    return {
        type = minion and minion.type or nil,
        name = minion and minion.minionData and minion.minionData.name or nil,
        level = minion and minion.level or nil,
        life = metric(minionOut, "Life"),
        energy_shield = metric(minionOut, "EnergyShield"),
        armour = metric(minionOut, "Armour"),
        evasion = metric(minionOut, "Evasion"),
        block = metric(minionOut, "BlockChance"),
        fire_resistance = metric(minionOut, "FireResist"),
        cold_resistance = metric(minionOut, "ColdResist"),
        lightning_resistance = metric(minionOut, "LightningResist"),
        chaos_resistance = metric(minionOut, "ChaosResist"),
        damage = metric(minionOut, "TotalDPS") or metric(minionOut, "CombinedDPS") or metric(minionOut, "AverageDamage"),
        average_damage = metric(minionOut, "AverageDamage"),
        speed = metric(minionOut, "Speed"),
        crit_chance = metric(minionOut, "CritChance"),
        hit_chance = metric(minionOut, "HitChance"),
        movement_speed = metric(minionOut, "EffectiveMovementSpeedMod"),
        limit = limit
    }
end

local function metrics()
    local output = build.calcsTab.mainOutput or {}
    local activeEffect = build.calcsTab.mainEnv and build.calcsTab.mainEnv.player
        and build.calcsTab.mainEnv.player.mainSkill
        and build.calcsTab.mainEnv.player.mainSkill.activeEffect
    local allocCount = 0
    if build.spec and build.spec.allocNodes then
        for _, node in pairs(build.spec.allocNodes) do
            if node.type ~= "ClassStart" then
                allocCount = allocCount + 1
            end
        end
    end
    return {
        class_name = build.spec and build.spec.curClassName or nil,
        ascendancy = build.spec and build.spec.curAscendClassName or nil,
        level = build.characterLevel,
        main_skill = activeEffect and activeEffect.grantedEffect and activeEffect.grantedEffect.name
            or nil,
        main_skill_group = build.mainSocketGroup,
        weapon_set = (build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.weaponSet)
            or (build.itemsTab and build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet)
            or 1,
        enemy = build.configTab.input.enemyIsBoss,
        frenzy = metric(output, "FrenzyCharges"),
        frenzy_charges = metric(output, "FrenzyCharges"),
        endurance_charges = metric(output, "EnduranceCharges"),
        power_charges = metric(output, "PowerCharges"),
        required_strength = metric(output, "ReqStr"),
        required_dexterity = metric(output, "ReqDex"),
        required_intelligence = metric(output, "ReqInt"),
        damage = metric(output, "TotalDPS"),
        total_ehp = metric(output, "TotalEHP"),
        life = metric(output, "Life"),
        life_unreserved = metric(output, "LifeUnreserved"),
        energy_shield = metric(output, "EnergyShield"),
        ward = metric(output, "Ward"),
        armour = metric(output, "Armour"),
        evasion = metric(output, "Evasion"),
        block = metric(output, "BlockChance"),
        fire_resistance = metric(output, "FireResist"),
        cold_resistance = metric(output, "ColdResist"),
        lightning_resistance = metric(output, "LightningResist"),
        chaos_resistance = metric(output, "ChaosResist"),
        fire_resistance_overcap = metric(output, "FireResistOverCap"),
        cold_resistance_overcap = metric(output, "ColdResistOverCap"),
        lightning_resistance_overcap = metric(output, "LightningResistOverCap"),
        chaos_resistance_overcap = metric(output, "ChaosResistOverCap"),
        strength = metric(output, "Str"),
        dexterity = metric(output, "Dex"),
        intelligence = metric(output, "Int"),
        spirit = metric(output, "Spirit"),
        spirit_reserved = metric(output, "SpiritReserved"),
        spirit_unreserved = metric(output, "SpiritUnreserved"),
        mana = metric(output, "Mana"),
        mana_unreserved = metric(output, "ManaUnreserved"),
        movement_speed = metric(output, "EffectiveMovementSpeedMod"),
        physical_max_hit = metric(output, "PhysicalMaximumHitTaken"),
        fire_max_hit = metric(output, "FireMaximumHitTaken"),
        cold_max_hit = metric(output, "ColdMaximumHitTaken"),
        lightning_max_hit = metric(output, "LightningMaximumHitTaken"),
        chaos_max_hit = metric(output, "ChaosMaximumHitTaken"),
        allocated_passive_count = allocCount,
        skill_offence = extractSkillOffence(output),
        minion_metrics = extractMinionMetrics(output)
    }
end

local function extractItemsFromSet(set)
    local items, details = {}, {}
    local itemsTab = build.itemsTab
    if not itemsTab or not set then return items, details end

    local function capture(slotName)
        local slotState = set[slotName]
        local itemId = slotState and slotState.selItemId
        if not itemId or itemId == 0 then return end
        local item = itemsTab.items[itemId]
        if not item then return end
        items[slotName] = item.raw
        details[slotName] = {
            id = itemId,
            slot = slotName,
            title = item.title or item.name or nil,
            base_name = item.baseName or nil,
            rarity = item.rarity or nil,
            type = item.type or nil,
            active = slotState.active ~= false,
            raw = item.raw
        }
    end

    if itemsTab.orderedSlots then
        for _, slot in ipairs(itemsTab.orderedSlots) do
            if slot.slotName then capture(slot.slotName) end
        end
    end
    for slotName, slotState in pairs(set) do
        if type(slotName) == "string" and type(slotState) == "table"
            and not items[slotName] and not slotName:match("^Jewel ") then
            capture(slotName)
        end
    end
    return items, details
end

local function extractItems()
    local itemsTab = build.itemsTab
    return extractItemsFromSet(itemsTab and itemsTab.activeItemSet or nil)
end

local function extractAllItemSets()
    local sets = {}
    local itemsTab = build.itemsTab
    if not itemsTab or not itemsTab.itemSets then return sets end
    local seen = {}
    local function pushSet(id)
        if not id or seen[id] then return end
        local set = itemsTab.itemSets[id]
        if not set then return end
        seen[id] = true
        local items, details = extractItemsFromSet(set)
        table.insert(sets, {
            id = id,
            title = set.title or ("Item Set " .. tostring(id)),
            weapon_set = set.weaponSet or 1,
            active = id == itemsTab.activeItemSetId,
            items = items,
            item_details = details
        })
    end
    if itemsTab.itemSetOrderList then
        for _, id in ipairs(itemsTab.itemSetOrderList) do pushSet(id) end
    end
    for id in pairs(itemsTab.itemSets) do pushSet(id) end
    return sets
end

local function extractJewels()
    local jewels = {}
    local spec = build.spec
    local itemsTab = build.itemsTab
    if not spec or not spec.jewels or not itemsTab then return jewels end
    for nodeId, itemId in pairs(spec.jewels) do
        local item = itemId and itemId ~= 0 and itemsTab.items[itemId] or nil
        if item then
            table.insert(jewels, {
                node_id = tostring(nodeId),
                item_id = itemId,
                title = item.title or item.name or nil,
                base_name = item.baseName or nil,
                rarity = item.rarity or nil,
                type = item.type or nil,
                raw = item.raw
            })
        end
    end
    table.sort(jewels, function(a, b) return tonumber(a.node_id) < tonumber(b.node_id) end)
    return jewels
end

local function extractSkillGroups()
    local groups = {}
    local skillsTab = build.skillsTab
    if not skillsTab or not skillsTab.socketGroupList then return groups end
    for index, group in ipairs(skillsTab.socketGroupList) do
        local gems = {}
        for _, gem in ipairs(group.gemList or {}) do
            local ge = gem.grantedEffect
            local isSupport = (ge and ge.support == true)
                or (gem.gemData and gem.gemData.grantedEffect and gem.gemData.grantedEffect.support == true)
                or false
            local spiritRes = nil
            if ge and ge.statSets and ge.statSets[1] and type(ge.statSets[1].spiritReservationFlat) == "number" then
                spiritRes = ge.statSets[1].spiritReservationFlat
            elseif ge and type(ge.spiritReservationFlat) == "number" then
                spiritRes = ge.spiritReservationFlat
            end
            local gd = gem.gemData
            local tags = gd and gd.tags or nil
            local skillTypes = ge and ge.skillTypes or nil
            local isMinion = (tags and tags.minion == true)
                or (skillTypes and SkillType and (skillTypes[SkillType.Minion] == true or skillTypes[SkillType.CreatesMinion] == true))
                or false
            local isCompanion = (tags and tags.companion == true)
                or (skillTypes and SkillType and (skillTypes[SkillType.Companion] == true or skillTypes[SkillType.CreatesCompanion] == true))
                or false
            local corruptLevel = type(gem.corruptLevel) == "number" and gem.corruptLevel or 0
            local baseLevel = type(gem.level) == "number" and gem.level or nil
            local totalLevel = baseLevel and (baseLevel + corruptLevel) or nil
            table.insert(gems, {
                name = (ge and ge.name) or gem.nameSpec or nil,
                name_spec = gem.nameSpec or nil,
                skill_id = gem.skillId or (ge and ge.id) or nil,
                gem_id = gem.gemId or nil,
                level = totalLevel,
                base_level = baseLevel,
                corrupt_level = corruptLevel ~= 0 and corruptLevel or nil,
                corrupted = gem.corrupted == true or nil,
                quality = gem.quality,
                enabled = gem.enabled ~= false,
                is_support = isSupport,
                is_minion = isMinion,
                is_companion = isCompanion,
                tag_string = gd and gd.tagString or nil,
                req_str_weight = gd and type(gd.reqStr) == "number" and gd.reqStr or nil,
                req_dex_weight = gd and type(gd.reqDex) == "number" and gd.reqDex or nil,
                req_int_weight = gd and type(gd.reqInt) == "number" and gd.reqInt or nil,
                skill_minion = gem.skillMinion or nil,
                skill_minion_item_set = gem.skillMinionItemSet or nil,
                spirit_reservation = spiritRes
            })
        end
        table.insert(groups, {
            index = index,
            enabled = group.enabled ~= false,
            label = group.label ~= "" and group.label or nil,
            slot = group.slot or nil,
            source = group.source or nil,
            set1 = group.set1 ~= false,
            set2 = group.set2 ~= false,
            is_main = index == build.mainSocketGroup,
            main_active_skill = group.mainActiveSkill or 1,
            gems = gems
        })
    end
    return groups
end

local function snapshot()
    local spec, nodes, seen = build.spec, {}, {}
    local allocatedCount, ascAllocatedCount = 0, 0
    local function add(node)
        if seen[node.id] then return end
        seen[node.id] = true
        local isAlloc = spec.allocNodes[node.id] ~= nil
        if isAlloc and node.type ~= "ClassStart" then
            allocatedCount = allocatedCount + 1
            if node.ascendancyId or node.ascendancyName then
                ascAllocatedCount = ascAllocatedCount + 1
            end
        end
        table.insert(nodes, {
            id = node.id,
            official_id = node.stringId,
            name = node.name,
            stats = node.sd,
            x = node.x,
            y = node.y,
            links = node.linkedId,
            allocated = isAlloc,
            allocation_mode = node.allocMode or 0,
            ascendancy_id = node.ascendancyId
        })
    end
    for _, node in pairs(spec.allocNodes) do
        add(node)
        for _, neighbour in ipairs(node.linked) do add(neighbour) end
    end
    local items, itemDetails = extractItems()
    local set = build.itemsTab.activeItemSet
    return {
        tree_version = spec.treeVersion,
        weapon_set = set and set.weaponSet or 1,
        active_item_set = {
            id = build.itemsTab.activeItemSetId,
            title = set and set.title or "Default",
            weapon_set = set and set.weaponSet or 1
        },
        nodes = nodes,
        allocated_count = allocatedCount,
        ascendancy_allocated_count = ascAllocatedCount,
        items = items,
        item_details = itemDetails,
        item_sets = extractAllItemSets(),
        jewels = extractJewels(),
        skill_groups = extractSkillGroups(),
        config = {
            enemy_is_boss = build.configTab and build.configTab.input and build.configTab.input.enemyIsBoss or nil,
            use_frenzy_charges = build.configTab and build.configTab.input and build.configTab.input.useFrenzyCharges or nil,
            override_frenzy_charges = build.configTab and build.configTab.input and build.configTab.input.overrideFrenzyCharges or nil
        }
    }
end

local function applyScenario(scenario, request)
    local input = build.configTab and build.configTab.input
    assert(input, "missing config")
    local preserve = request and request.preserve_config == true
    if request and (request.weapon_set == 1 or request.weapon_set == 2) and build.itemsTab and build.itemsTab.activeItemSet then
        build.itemsTab.activeItemSet.weaponSet = request.weapon_set
        build.itemsTab.buildFlag = true
        build.buildFlag = true
        if type(request.main_socket_group) == "number" then
            build.mainSocketGroup = request.main_socket_group
        else
            selectMainSkillForWeaponSet(request.weapon_set)
        end
    end
    if not preserve or scenario ~= nil then
        input.enemyIsBoss = scenario == "pinnacle" and "Pinnacle" or "None"
    end
    if request and type(request.conditions) == "table" then
        if type(request.conditions.frenzy_charges) == "number" then
            input.useFrenzyCharges = request.conditions.frenzy_charges > 0
            input.overrideFrenzyCharges = request.conditions.frenzy_charges
        end
    elseif not preserve then
        -- Preserve POC-01 synthetic fixture defaults (3 Frenzy Charges) when preserve_config is not set.
        input.useFrenzyCharges = true
        input.overrideFrenzyCharges = 3
    end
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
        baseMainSocketGroup = build.mainSocketGroup
        applyScenario(request.scenario, request)
        active = request.build_xml
        return reply(request, "ok", { metrics = metrics(), snapshot = snapshot(), loaded = true })
    elseif request.operation == "calculate" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        applyScenario(request.scenario, request)
        return reply(request, "ok", { metrics = metrics() })
    elseif request.operation == "compare_item" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        if type(request.item_text) ~= "string" or request.item_text == "" then
            return reply(request, "needs_input", {}, {}, { "item_text is required" })
        end
        applyScenario(request.scenario, request)
        local before = metrics()
        local success, slot, after = pcall(function()
            local item = new("Item"):Item(request.item_text)
            local itemSlot = item.base and item:GetPrimarySlot()
            if not itemSlot then error("candidate item has no recognised PoE2 slot") end
            local targetSlot = request.slot or itemSlot
            if request.slot and request.slot ~= itemSlot then
                local itemSet = build.itemsTab.activeItemSet
                if not (build.itemsTab.slots[targetSlot] and build.itemsTab:IsItemValidForSlot(item, targetSlot, itemSet)) then
                    error("candidate slot is " .. tostring(itemSlot) .. ", expected " .. tostring(request.slot))
                end
                build.itemsTab:AddItem(item, true)
                build.itemsTab.slots[targetSlot]:SetSelItemId(item.id)
                build.itemsTab:PopulateSlots()
            else
                build.itemsTab:EquipItemInSet(item, build.itemsTab.activeItemSetId)
            end
            build.buildFlag = true
            applyScenario(request.scenario, request)
            return targetSlot, metrics()
        end)
        newBuild()
        loadBuildFromXML(active, "poc-01")
        applyScenario(request.scenario, request)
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
    elseif request.operation == "compare_tree" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        local addList = type(request.add_nodes) == "table" and request.add_nodes or {}
        local removeList = type(request.remove_nodes) == "table" and request.remove_nodes or {}
        if #addList == 0 and #removeList == 0 then
            return reply(request, "needs_input", {}, {}, { "add_nodes or remove_nodes is required" })
        end
        applyScenario(request.scenario, request)
        local before = metrics()
        local beforeIds = {}
        for id, node in pairs(build.spec.allocNodes or {}) do
            if node.type ~= "ClassStart" then beforeIds[tostring(id)] = true end
        end
        local success, after, addedIds, removedIds = pcall(function()
            build.spec.allocMode = build.spec.allocMode or 0
            build.spec:BuildAllDependsAndPaths()
            for _, rawId in ipairs(removeList) do
                local nid = tonumber(rawId)
                local node = nid and build.spec.nodes[nid] or nil
                if not node then error("unknown remove node id: " .. tostring(rawId)) end
                if build.spec.allocNodes[nid] then
                    build.spec:DeallocNode(node)
                    build.spec:BuildAllDependsAndPaths()
                end
            end
            for _, rawId in ipairs(addList) do
                local nid = tonumber(rawId)
                local node = nid and build.spec.nodes[nid] or nil
                if not node then error("unknown add node id: " .. tostring(rawId)) end
                if not build.spec.allocNodes[nid] then
                    build.spec:AllocNode(node)
                    build.spec:BuildAllDependsAndPaths()
                end
            end
            build.spec:AddUndoState()
            build.buildFlag = true
            applyScenario(request.scenario, request)
            local afterIds = {}
            for id, node in pairs(build.spec.allocNodes or {}) do
                if node.type ~= "ClassStart" then afterIds[tostring(id)] = true end
            end
            local added, removed = {}, {}
            for id in pairs(afterIds) do
                if not beforeIds[id] then table.insert(added, id) end
            end
            for id in pairs(beforeIds) do
                if not afterIds[id] then table.insert(removed, id) end
            end
            table.sort(added, function(a, b) return tonumber(a) < tonumber(b) end)
            table.sort(removed, function(a, b) return tonumber(a) < tonumber(b) end)
            return metrics(), added, removed
        end)
        newBuild()
        loadBuildFromXML(active, "poc-01")
        applyScenario(request.scenario, request)
        if not success then
            return reply(request, "failed", {}, {}, { tostring(after) })
        end
        return reply(request, "ok", {
            added_nodes = addedIds,
            removed_nodes = removedIds,
            net_points = #addedIds - #removedIds,
            base_metrics = before,
            variant_metrics = after,
            deltas = deltas(before, after),
            constraint_checks = constraintChecks(before, after),
            restored = true
        })
    elseif request.operation == "evaluate_skills" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        local scList = type(request.scenarios) == "table" and #request.scenarios > 0 and request.scenarios or { "mapping", "pinnacle" }
        local skillsTab = build.skillsTab
        local origGroup = build.mainSocketGroup
        local origWs = build.itemsTab and build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet or 1
        local results = {}
        if skillsTab and skillsTab.socketGroupList then
            for idx, group in ipairs(skillsTab.socketGroupList) do
                if group.enabled ~= false and group.gemList and #group.gemList > 0 then
                    local activeName = nil
                    for _, gem in ipairs(group.gemList) do
                        local ge = gem.grantedEffect
                        local isSup = (ge and ge.support == true)
                            or (gem.gemData and gem.gemData.grantedEffect and gem.gemData.grantedEffect.support == true)
                            or false
                        if gem.enabled ~= false and not isSup then
                            activeName = (ge and ge.name) or gem.nameSpec
                            break
                        end
                    end
                    if activeName then
                        local ws = group.set1 ~= false and 1 or (group.set2 ~= false and 2 or 1)
                        for _, sc in ipairs(scList) do
                            local okCalc, m = pcall(function()
                                applyScenario(sc, {
                                    preserve_config = request.preserve_config,
                                    weapon_set = ws,
                                    main_socket_group = idx,
                                })
                                return metrics()
                            end)
                            if okCalc and m then
                                local off = m.skill_offence or {}
                                table.insert(results, {
                                    group_index = idx,
                                    skill_name = m.main_skill or activeName,
                                    scenario = sc,
                                    weapon_set = m.weapon_set or ws,
                                    damage = m.damage,
                                    combined_dps = off.combined_dps,
                                    dot_dps = off.dot_dps,
                                    average_damage = off.average_damage,
                                    average_hit = off.average_hit,
                                    speed = off.speed,
                                    time = off.time,
                                    cooldown = off.cooldown,
                                    hit_chance = off.hit_chance,
                                    crit_chance = off.crit_chance,
                                    crit_multiplier = off.crit_multiplier,
                                    crit_bonus_pct = off.crit_bonus_pct,
                                    mana_cost = off.mana_cost,
                                    life_cost = off.life_cost,
                                    show_average = off.show_average,
                                    damage_types = off.damage_types,
                                    dot_breakdown = off.dot_breakdown,
                                    pre_mitigation_avg_hit = off.pre_mitigation_avg_hit,
                                    pre_mitigation_dps = off.pre_mitigation_dps,
                                    total_ehp = m.total_ehp,
                                    minion_metrics = m.minion_metrics,
                                })
                            end
                        end
                    end
                end
            end
        end
        applyScenario(request.scenario or "mapping", {
            preserve_config = request.preserve_config,
            weapon_set = origWs,
            main_socket_group = origGroup,
        })
        return reply(request, "ok", { skill_calculations = results })
    elseif request.operation == "stat_weights" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        local probes = type(request.probes) == "table" and request.probes or {}
        if #probes == 0 then
            return reply(request, "needs_input", {}, {}, { "probes array is required" })
        end
        local origGroup = build.mainSocketGroup
        local origWs = build.itemsTab and build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.weaponSet or 1
        applyScenario(request.scenario, request)
        local base = metrics()
        local configTab = build.configTab
        local configSet = configTab.configSets and configTab.configSets[configTab.activeConfigSetId]
        local hadList = configSet and type(configSet.customModsList) == "table"
        local origList = {}
        if hadList then
            for i, blk in ipairs(configSet.customModsList) do origList[i] = blk end
        end
        local origLegacy = configSet and configSet.input and configSet.input.customMods or ""
        local weights = {}
        for _, probe in ipairs(probes) do
            if type(probe) == "table" and type(probe.mod) == "string" and probe.mod ~= "" then
                if configSet then
                    if not hadList then
                        configSet.customModsList = {}
                        if origLegacy ~= "" then
                            table.insert(configSet.customModsList, { title = "Default", enabled = true, text = origLegacy })
                        end
                    end
                    table.insert(configSet.customModsList, { title = "__probe", enabled = true, text = probe.mod })
                end
                local okProbe, after = pcall(function()
                    configTab:BuildModList()
                    wipeGlobalCache()
                    build.calcsTab:BuildOutput()
                    return metrics()
                end)
                if configSet then
                    configSet.customModsList = {}
                    for i, blk in ipairs(origList) do configSet.customModsList[i] = blk end
                    if not hadList then configSet.customModsList = nil end
                end
                if okProbe and after then
                    local dEhp = (after.total_ehp or 0) - (base.total_ehp or 0)
                    local dDmg = (after.damage or 0) - (base.damage or 0)
                    local pctEhp = (base.total_ehp and base.total_ehp > 0) and (dEhp / base.total_ehp * 100) or 0
                    local pctDmg = (base.damage and base.damage > 0) and (dDmg / base.damage * 100) or 0
                    table.insert(weights, {
                        key = probe.key,
                        kind = probe.kind or "defence",
                        mod = probe.mod,
                        delta_ehp = dEhp,
                        pct_ehp = pctEhp,
                        delta_damage = dDmg,
                        pct_damage = pctDmg,
                        delta_phys_hit = (after.physical_max_hit or 0) - (base.physical_max_hit or 0),
                        delta_fire_hit = (after.fire_max_hit or 0) - (base.fire_max_hit or 0),
                        delta_cold_hit = (after.cold_max_hit or 0) - (base.cold_max_hit or 0),
                        delta_light_hit = (after.lightning_max_hit or 0) - (base.lightning_max_hit or 0),
                        delta_chaos_hit = (after.chaos_max_hit or 0) - (base.chaos_max_hit or 0),
                        delta_life = (after.life or 0) - (base.life or 0),
                        delta_armour = (after.armour or 0) - (base.armour or 0),
                    })
                end
            end
        end
        if configSet then
            configSet.customModsList = {}
            for i, blk in ipairs(origList) do configSet.customModsList[i] = blk end
            if not hadList then configSet.customModsList = nil end
        end
        applyScenario(request.scenario or "mapping", {
            preserve_config = request.preserve_config,
            weapon_set = origWs,
            main_socket_group = origGroup,
        })
        return reply(request, "ok", {
            scenario = request.scenario or "mapping",
            weapon_set = base.weapon_set or 1,
            main_skill = base.main_skill,
            main_skill_group = base.main_skill_group,
            base_ehp = base.total_ehp,
            base_damage = base.damage,
            weights = weights,
        })
    elseif request.operation == "restore" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        newBuild()
        loadBuildFromXML(active, "poc-01")
        applyScenario(request.scenario, request)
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
