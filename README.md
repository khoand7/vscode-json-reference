# JSON Reference

Turn cryptic numeric codes and enum values in your JSON, JSONC, and YAML files into human-readable meanings — **inline**, on **hover**, and via **autocomplete** — without modifying your data files.

![JSON Reference demo](images/demo.gif)

---

## Features

- **Inline faded meanings:** Displays `// Pending` at the end of single-enum lines and automatically includes keys (`// status: Paid // role: Administrator`) when multiple enum keys appear on the same line. Minified lines are automatically ignored.
- **JSON, JSONC & YAML support:** Works seamlessly across `.json`, `.jsonc`, `.yaml`, and `.yml` files.
- **Enum autocomplete:** Suggests defined enum values at mapped paths, searchable by both raw value and human-readable meaning.
- **Hover & Go to Definition:** Hover any mapped enum value to inspect its full meaning, matched rule, config scope, and jump straight to its definition.
- **1-click Path Binding:** Right-click any value and run **JSON Reference: Bind Current Path to Enum…** to generate `$.orders[*].status` / `$..status` rules automatically.
- **Project & Global scopes:** Share `.jsonreference` in Git with your team, override locally with `.vscode/json-reference.json`, and keep personal/cross-project enums in `~/.jsonreference`.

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
      "3": "Cancelled"
    },
    "UserRole": {
      "ADM": "Administrator",
      "EDT": "Editor",
      "VWR": "Viewer"
    }
  },
  "mappings": [
    {
      "fileMatch": ["**/*.json", "**/*.yaml", "**/*.yml"],
      "paths": {
        "$.status": "OrderStatus",
        "$.orders[*].status": "OrderStatus",
        "$.orders[*].role": "UserRole"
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
  ]
}
```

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
| `$.permissions[*]` | Each item in an array | `permissions: [1, 2]` |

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
