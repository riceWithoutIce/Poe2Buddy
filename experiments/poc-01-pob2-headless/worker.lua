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
    return {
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
        active = request.build_xml
        return reply(request, "ok", { metrics = metrics(), loaded = true })
    elseif request.operation == "calculate" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        return reply(request, "ok", { metrics = metrics() })
    elseif request.operation == "restore" then
        if not active then
            return reply(request, "needs_input", {}, {}, { "load_build must succeed first" })
        end
        newBuild()
        loadBuildFromXML(active, "poc-01")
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
