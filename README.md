# JSON Reference

Turn cryptic numeric codes, enum values, and index-based arrays in your JSON, JSONC, and YAML files into human-readable meanings — **inline**, on **hover**, via **autocomplete**, and across **VS Code Diff views** — without modifying your data files.

![JSON Reference demo](images/demo.gif)

---

## Features

- **Smart inline meanings:**
  - Single-enum line: `// Pending`
  - Multi-key line: automatically includes keys (`// status: Paid // role: Administrator`) so values stay unambiguous regardless of key order
  - Value-based enum array: `// Read // Write`
  - Index-based array (`by: "index"`): `// Clamp: true // UnClamp: false // Blow: true // Move: false`
  - Minified lines (> 2000 chars) are automatically ignored.
- **JSON, JSONC & YAML support:** Works seamlessly across `.json`, `.jsonc`, `.yaml`, `.yml`, and both panes of VS Code **Diff Editors** (e.g. Git Diff).
- **Enum autocomplete:** Suggests defined enum values at mapped paths, searchable by both raw value and human-readable meaning.
- **Hover & Go to Definition:** Hover any mapped enum value or index-based array item to inspect its full meaning, matched rule, config scope, and jump straight to its definition.
- **1-click Path Binding:** Right-click any value and run **JSON Reference: Bind Current Path to Enum…** to generate `$.orders[*].status` / `$..status` rules automatically.
- **Project & Global scopes:** Share `.jsonreference` in Git with your team, override locally with `.vscode/json-reference.json`, and keep personal/cross-project enums in `~/.jsonreference`.

---

## Bind Path from UI

Right-click any value (or array key) and choose **JSON Reference: Bind Current Path to Enum…** to pick a path pattern, create a new enum (or select an existing one), and save directly to `.jsonreference` — annotations appear immediately:

![Bind Current Path to Enum demo](images/demo2.gif)

---

## Installation

Install **JSON Reference** from the VS Code Marketplace, or from the terminal:

```bash
code --install-extension khoand7.vscode-json-reference
```

---

## Quick Start

1. Run **JSON Reference: Open Project Config File** (`Ctrl+Shift+P` / `Cmd+Shift+P`) to create `.jsonreference` (or `.vscode/json-reference.json`).
2. Define your enums and path mappings:

```jsonc
{
  "enums": {
    "OrderStatus": {
      "0": "Draft",
      "1": "Pending",
      "2": "Paid",
      "3": "Shipped",
      "4": "Cancelled"
    },
    "UserRole": {
      "ADM": "Administrator",
      "EDT": "Editor",
      "VWR": "Viewer"
    },
    "Operation": {
      "0": "Clamp",
      "1": "UnClamp",
      "2": "Blow",
      "3": "Move"
    }
  },
  "mappings": [
    {
      "fileMatch": ["**/*.json", "**/*.yaml", "**/*.yml"],
      "paths": {
        "$.status": "OrderStatus",
        "$.orders[*].status": "OrderStatus",
        "$.orders[*].role": "UserRole",
        "$.operation[*]": { "enum": "Operation", "by": "index" }
      }
    }
  ]
}
```

3. Open your JSON or YAML file — meanings appear inline, on hover, and in autocomplete:

```json
{
  "status": 1,                                 // Pending
  "orders": [
    { "id": 1001, "status": 2, "role": "ADM" } // status: Paid // role: Administrator
  ],
  "operation": [true, false, true, false]      // Clamp: true // UnClamp: false // Blow: true // Move: false
}
```

---

## Index-Based Arrays (`by: "index"`)

For arrays where each **0-based position** represents a named flag or parameter (such as `[true, false, true, false]` or `[100, 200, 50]`), map the array path using `{ "enum": "<EnumName>", "by": "index" }`:

```jsonc
{
  "enums": {
    "Operation": {
      "0": "Clamp",
      "1": "UnClamp",
      "2": "Blow",
      "3": "Move"
    }
  },
  "mappings": [
    {
      "paths": {
        "$.operation[*]": { "enum": "Operation", "by": "index" }
      }
    }
  ]
}
```

Each element is annotated with `// {meaning}: {value}` by default (customizable via `jsonReference.inline.indexItemFormat`).

> **Tip (from the UI):** Place your cursor on any element inside an array (e.g. `true` in `"operation": [true, false, true, false]`), right-click → **JSON Reference: Bind Current Path to Enum…**, choose **By index (`by: "index"`)**, and enter comma-separated names (`Clamp, UnClamp, Blow, Move`) to generate the enum and rule automatically.

---

## Configuration Precedence

Configuration files are merged from lowest to highest priority (key-level merge for enums):

1. Custom `jsonReference.configFile` *(highest, if configured)*
2. `.vscode/json-reference.json` *(project override)*
3. `.jsonreference` *(project root — shareable via Git)*
4. `~/.jsonreference` *(global config — configurable via `jsonReference.globalConfigFile`)*

---

## Supported Path Patterns

| Pattern | Meaning | Example Matches |
| --- | --- | --- |
| `$.status` (or `status`) | Exact path from root | `status` at root |
| `$.orders[*].status` | Wildcard for any array element | `orders[0].status`, `orders[5].status` |
| `$.regions.*.status` | Wildcard for any single-level object key | `regions.vn.status` |
| `$..status` | Recursive match at any depth | `$.status`, `$.a.b[0].status` |
| `$.permissions[*]` | Each item in an array (value-based or `by: "index"`) | `permissions: [1, 2]`, `operation: [true, false]` |

---

## Commands

| Command | Description |
| --- | --- |
| `JSON Reference: Bind Current Path to Enum…` | Bind the path at the cursor to an existing or new enum |
| `JSON Reference: Copy Path` | Copy the JSON/YAML path at the cursor |
| `JSON Reference: Toggle Inline Descriptions` | Toggle end-of-line enum meanings on/off |
| `JSON Reference: Open Project Config File` | Open or create `.vscode/json-reference.json` / `.jsonreference` |
| `JSON Reference: Open Global Config File` | Open or create `~/.jsonreference` |
| `JSON Reference: Browse All Enums` | Fuzzy-search all configured enums and jump to their definition |
| `JSON Reference: Reload Configuration` | Force-reload all project and global config files |

---

## Support

If you find this extension useful, you can support its development: [☕ Buy me a coffee on Ko-fi](https://ko-fi.com/khoandanvy)

Feeling tired from work? Take a short break and practice guided breathing exercises on my website: [zen.anvyhome.net](https://zen.anvyhome.net)

---

## License

MIT
