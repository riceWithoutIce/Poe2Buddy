# POC-01 JSONL Protocol

This protocol connects the Poe2Buddy application core to an isolated PoB2
headless adapter. One JSON object is sent per line and one JSON object is
returned per line. The adapter never edits the submitted Build text.

## Request envelope

~~~json
{
  "request_id": "req-001",
  "operation": "load_build",
  "build_xml": "<PathOfBuilding2>...</PathOfBuilding2>",
  "scenario": "mapping",
  "conditions": {}
}
~~~

Required fields are request_id and operation. build_xml is required by
load_build. scenario is one of mapping or pinnacle_boss.

Supported operations in POC-01 are load_build, calculate, compare_item,
restore, and status.

## Response envelope

~~~json
{
  "request_id": "req-001",
  "status": "ok",
  "result": {},
  "warnings": [],
  "errors": [],
  "calculation_context": {
    "engine_name": "PathOfBuilding-PoE2",
    "engine_version": "0.26.0",
    "engine_revision": "3d6df1a6600976d50131baa5698e606f31e51db5",
    "scenario": "mapping",
    "generated_at": "2026-12-16T00:00:00Z"
  },
  "evidence": []
}
~~~

status is one of ok, partial, needs_input, unsupported, engine_unavailable,
or failed. An unavailable engine must never produce metrics.

## Metric contract

When the engine is available, result.metrics may include the main skill,
damage, total EHP, life, energy shield, armour, evasion, block, resistances,
attributes, spirit, mana, and maximum hit values.

compare_item returns base_metrics, variant_metrics, deltas, and
constraint_checks. A constraint failure is structured and does not turn an
otherwise valid calculation into an invented recommendation.

## Evidence requirements

Every calculated response records the engine revision, scenario, input hash,
and generation time. The adapter must return a warning when a metric is
unavailable or not modelled by PoB2. The first worker milestone implements
`status`, `load_build`, `calculate`, `compare_item`, and `restore`. Item
comparison restores the base XML before returning and includes structured
constraint checks.
