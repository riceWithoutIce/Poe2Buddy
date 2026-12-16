# POC-01 PoB2 Headless Adapter

This experiment validates the boundary between Poe2Buddy and a fixed PoB2
headless engine. It is not the production MCP server.

## Scope

- Fixed PoB2 baseline \`v0.26.0\`
- Revision \`3d6df1a6600976d50131baa5698e606f31e51db5\`
- JSONL over stdin/stdout
- Local, disposable runtime data under \`.local/poc-01/\`
- No account credentials, game process access, or Trade requests

## Planned layout

~~~text
.local/poc-01/
├── pob2/
├── evidence/
└── runtime/
~~~

The downloaded engine and all logs stay under \`.local/poc-01/\`.

## Environment

\`POE2_POB2_ROOT\` points to the unpacked PoB2 directory. Until it is set and
the expected files are present, \`status\` reports \`engine_unavailable\` and
calculation requests return no metrics.

The first engine check expects \`HeadlessWrapper.lua\`, \`lua51.dll\`,
\`Launch.lua\`, and a \`PathOfBuilding2\` source tree.

## Validation sequence

1. Run the adapter with a \`status\` request and confirm the unavailable state.
2. Add the official PoB2 portable package only under \`.local/poc-01/pob2/\`.
3. Run the status check again and record detected engine information.
4. Add a synthetic Build fixture and verify load, calculate, compare and restore.
5. Repeat with a redacted Knight + Eviscerate export.
6. Run without network access and compare the evidence files.

The experiment is not passed by process startup alone. The summary separately
records adapter behavior, engine consistency, replacement and restore,
determinism, and mechanisms that still need game validation.

The current worker path implements `status`, `load_build`, `calculate`,
`compare_item`, and `restore`. Item comparison is limited to one recognized
slot at a time and restores the base XML before returning. The portable package
and the two HeadlessWrapper files are local runtime inputs and are never
committed.
