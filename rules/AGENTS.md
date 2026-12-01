# ZoomCockpit Codebase Graph Navigation

When checking blast radius before/after edits, recovering context after compaction, inspecting multi-file structure, or locating unknown cross-file collaborators, prefer the `zoom-cockpit_cockpit` MCP server (`brief`, `locate`, `zoom`, `impact`) over dumping full files or blind repository-wide `grep` loops.

## Mandatory Multi-Workspace Rule

- The `zoom-cockpit_cockpit` MCP server runs with `--require-root`. **Always pass `root` set to the active workspace's absolute directory path** on every `brief`, `locate`, `zoom`, and `impact` call.

## Task-Signal Routing

1. **Before & After Edits (`impact` — Highest Priority)**:
   - Before changing exported signatures, shared modules, or routes: call `impact({ root, targets: ["path/to/file.ext"], compact: true })` to inspect callers, `<=3`-hop tests, `[hub:escalate-tests]` warnings, and exact test commands.
   - After editing code: call `impact({ root, diff: true, compact: true })` to audit uncommitted `git diff` changes for dangling removed symbols or signature-changed callers and get the exact regression command.
2. **Post-Compaction & Repo Overview (`brief`)**:
   - After context compaction or on a dirty workspace, call `brief({ root, focus: "auto", budget: 3000 })` to restore uncommitted changed files, PPR neighbors, and unverified impact status in one call.
   - For a cold repository map, call `brief({ root, budget: 3000 })` or pass `focus: "<files or task>"`.
3. **Semantic & Cross-File Discovery (`locate`)**:
   - Call `locate({ root, query, compact: true, withSymbols: true, budget: 4000 })` for zero-model millisecond multi-channel RRF(k=60) discovery with query-ranked `[startLine, endLine]` coordinates (session-seen files are auto-demoted; pass `includeSeen: true` to opt out).
   - If `no_candidates` or `confidence: "low"` is returned, stop expanding and switch to native `rg` / targeted file read.
4. **Multi-File Skeleton & Bounded Source (`zoom`)**:
   - Call `zoom({ root, targets: ["a.ext", "b.ext"], skeleton: true, compact: true, budget: 3000 })` to inspect structure across one or multiple files at ~70%–85% lower token cost.
   - Read only the exact lines needed via `zoom({ root, targets: ["path/to/file.ext:start-end"], source: true, compact: true })` or native `read_file` with those bounds.
5. **Translate CLI Hints to MCP**:
   - Execute the equivalent `zoom-cockpit_cockpit` MCP tool with `root` instead of shelling out to CLI hints printed inside tool outputs.

## When Plain Search Is Better

- Use exact lexical search (`rg` / `grep`) directly for exact error literals, log codes, UUIDs, environment variables, or 100% literal enumeration during a global rename.
