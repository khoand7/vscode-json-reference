# Changelog

All notable changes to **JSON Reference** will be documented in this file.

## [0.1.0] - 2026-12-27

### Added
- Inline end-of-line enum annotations for JSON, JSONC, and YAML files (including both panes of VS Code Diff Editors):
  - Single-enum line: `// Pending`
  - Multi-key line: automatically includes keys (`// status: Paid // role: Administrator`)
  - Value-based enum arrays: `// Read // Write`
  - Index-based arrays (`{ "enum": "Operation", "by": "index" }`): `// Clamp: true // UnClamp: false // Blow: true // Move: false`
  - Automatically ignores minified lines (> 2000 chars).
- Multi-scope configuration with strict precedence: custom `configFile` > `.vscode/json-reference.json` > `.jsonreference` > global `~/.jsonreference`.
- Path pattern matching (`$.a.b`, `$.items[*].status`, `$.map.*.status`, `$..status`) and workspace-relative `fileMatch` globs.
- Enum autocomplete (`CompletionItemProvider`) searchable by both raw value and meaning for JSON, JSONC, and YAML.
- Hover tooltips with full meaning, matched rule, scope, and clickable **Open Definition** link (supports both value-based and index-based lookups).
- 1-click **Bind Current Path to Enum…** command with comment-preserving JSONC config edits, plus **Copy Path**, **Browse All Enums**, **Toggle Inline**, and 3-layer auto-reload watcher.
- JSON Schema validation for `.jsonreference` and `.vscode/json-reference.json`.
