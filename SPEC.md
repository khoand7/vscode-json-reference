# Specification: `vscode-json-reference`

> **Status:** Draft v0.2 — Updated per review feedback  
> **Reference Architecture:** [`vscode-uuid-reference`](https://github.com/khoand7/vscode-uuid-reference)  
> **Repository:** [`khoand7/vscode-json-reference`](https://github.com/khoand7/vscode-json-reference)

---

## 1. Overview & Problem Statement

When working with structured data files (JSON, JSONC, and YAML — such as API payloads, test fixtures, system configs, game data, or database exports), developers frequently encounter opaque enum values like numeric codes (`"status": 3`, `role: 1`, `flags: [2, 4]`) or short abbreviations (`"type": "TX_02"`).

- Standard JSON **does not allow comments**.
- JSON Schema can document enums, but authoring schemas is verbose and VS Code **only shows enum descriptions on hover or autocomplete**, not inline while scanning a file.

**`vscode-json-reference`** follows the lightweight, zero-friction philosophy of `vscode-uuid-reference`: users define simple key-value enum dictionaries (at project or global scope) and map JSON/YAML paths to those enums. The extension then renders human-readable meanings **inline** in the editor — along with hover tooltips and enum autocomplete — without modifying the underlying files.

---

## 2. Market Analysis

### 2.1. Current VS Code Marketplace Landscape

| Category | Representative Extensions | How They Work | Market Gap |
| --- | --- | --- | --- |
| **Built-in JSON/YAML Schema** | VS Code JSON, Red Hat YAML, *Nifty JSON Schema* | Uses `enum`, `enumDescriptions`, `oneOf`/`const` in JSON Schema | Shows descriptions on hover/completion only — **no inline annotations**. Heavy to author and maintain for internal fixtures, mocks, or legacy configs. |
| **External JSON Comments** | *JSON Comments Companion*, *JSON Meta Comment*, *JSON Commenter* | Stores static comments per file/key in companion files (e.g. `.meta.json`) | Comments are tied to **keys or positions**, not reusable **value-based enum dictionaries**. |
| **Visual JSON/YAML Editors** | *YAML/JSON Table Editor*, *Contract Designer JSON Editor* | Opens files in a spreadsheet/form UI driven by schemas | Replaces the text-editing workflow; too heavy when developers just want to read/edit raw text quickly. |
| **Code Inlay Hints / Fixed Lookups** | *Inline Parameters*, *vscode-uuid-reference*, *error-code-lookup* | Inlay hints for programming languages or regex-based lookups (UUIDs, error codes) | Not path-aware in structured data (`1` under `status` means something completely different from `1` under `role`). |

### 2.2. Market Positioning & Target Audience
- **Positioning:** Virtually **no direct competitor** specifically solves *"User-defined Enum Dictionary + Path Mapping → Inline Value Annotations + Autocomplete for JSON/JSONC/YAML"*.
- **Target Users:**
  1. **Backend / Fullstack / QA Engineers:** Reading API responses, webhook payloads, test fixtures, and DB seeds with numeric status/type codes.
  2. **Game Developers (Unity, Unreal, Godot, Cocos, etc.):** Managing large sets of JSON/YAML config tables (`itemType`, `rarity`, `skillEffect`, `elementId`).
  3. **Enterprise / DevOps Engineers:** Working with legacy JSON/YAML configs full of short domain codes.
  4. **Existing `vscode-uuid-reference` users:** Natural cross-promotion within the `khoand7` extension ecosystem.
- **Market Size:** Niche, yet broader than `vscode-uuid-reference` since numeric/short-code enums in JSON/YAML are more common than standalone UUIDs. Adoption hinges on **fast onboarding (< 30 seconds)** and clear before/after demo visuals.

---

## 3. Pros, Cons & Technical Risks

### 3.1. Strengths
1. **Instant readability:** Understand magic numbers and enum codes at a glance without hovering line by line or cross-referencing codebases.
2. **Non-invasive:** Inline hints are virtual VS Code decorations; JSON/YAML files stay 100% valid and untouched.
3. **Far lighter than JSON Schema:** Defining an enum is just a flat `"value": "meaning"` object.
4. **Unified JSON, JSONC & YAML support:** One configuration format covers all three formats seamlessly.
5. **Team-shareable via version control:** `.jsonreference` (or `.vscode/json-reference.json`) can be committed directly to the Git/GitHub repository so every developer on the project automatically shares the same enum definitions and path mappings.

### 3.2. Weaknesses & Mitigations

| Challenge | Severity | Mitigation |
| --- | --- | --- |
| **Cold-start friction:** Unlike UUIDs (auto-detected by format), enums require mapping `path -> enum`. | **High** | Provide a **1-click "Bind Current Path to Enum…"** command (context menu / Quick Fix) that infers candidate paths (`$.orders[*].status`, `$..status`) and writes directly to the config file. |
| **Invalid syntax while typing:** Partial edits break `JSON.parse` and would cause inline hints to flicker or vanish. | **High** | Use fault-tolerant parsers: Microsoft's `jsonc-parser` for JSON/JSONC and `yaml` (v2) for YAML, both of which produce partial ASTs with exact character ranges. |
| **Performance on large files (5MB+):** Re-parsing ASTs on every keystroke can lag the editor. | **Medium** | Cache parsed ASTs by `document.version`, debounce edits (250ms) and scrolls (100ms), enforce `maxFileSizeKb` (default 5MB), and decorate `visibleRanges` + buffer only. |
| **Visual clutter on compact/minified lines:** Minified or overly dense lines can produce unreadable suffixes. | **Medium** | **Ignore minified lines** (skip lines exceeding `MAX_ANNOTATED_LINE_LENGTH`, default 2000 chars, or minified single-line payloads). For normal compact lines, enforce `maxPerLine`, `maxLength`, and provide a quick toggle command. |
| **Overlap with existing JSON Schemas:** Teams with mature schemas may not want to duplicate enums. | **Low (Opportunity)** | Phase 2 can add importing enums from JSON Schema, OpenAPI, or TypeScript `enum` files. |

---

## 4. Functional Specification (MVP v0.1)

### 4.1. Supported Languages
- `json` (`.json`)
- `jsonc` (`.jsonc`, `.vscode/*.json`, etc.)
- `yaml` (`.yaml`, `.yml`)

### 4.2. Inline Annotation Display

Displayed as faded italic text (`editorCodeLens.foreground`) at the end of the line, matching `vscode-uuid-reference`:

- **Single enum on a line (JSON):**
  ```json
  "status": 1,                                 // Pending
  ```
- **Single enum on a line (YAML):**
  ```yaml
  status: 1                                    // Pending
  ```
- **Multiple enums with distinct keys on the same line** (automatically includes key names for clarity):
  ```json
  { "status": 1, "role": "ADM" },              // status: Pending // role: Administrator
  ```
- **Value-based enum array:**
  ```json
  "permissions": [1, 2],                       // Read // Write
  ```
  ```yaml
  permissions: [1, 2]                          // Read // Write
  ```
- **Index-based array (`{ "enum": "Operation", "by": "index" }`):**
  ```json
  "operation": [true, false, true, false]      // Clamp: true // UnClamp: false // Blow: true // Move: false
  ```
  ```yaml
  operation: [true, false, true, false]        // Clamp: true // UnClamp: false // Blow: true // Move: false
  ```

**Display rules:**
- Annotations appear in left-to-right order of the matched values on that line.
- Default formats (all customizable via settings):
  - Single-enum line or value-based array: `// {meaning}` (`jsonReference.inline.itemFormat`)
  - Multi-key line (≥ 2 distinct object keys): `// {key}: {meaning}` (`jsonReference.inline.multiItemFormat`)
  - Index-based array (`by: "index"`): `// {meaning}: {value}` (`jsonReference.inline.indexItemFormat`)
- Duplicate annotations on the same line are deduplicated by default (`jsonReference.inline.deduplicateOnLine: true`), keyed by `(key, enum, value)` for value-based rules and `(enum, index)` for index-based arrays.
- If a line contains more than `maxPerLine` (default `4`) matches, append `(+N more)`.
- **Minified lines are ignored:** Lines exceeding `MAX_ANNOTATED_LINE_LENGTH` (default `2000` characters) or detected as minified single-line payloads are automatically skipped.
- Values on a mapped path that are **not found** in the enum dictionary are silently skipped by default.
- Configuration files themselves (`.vscode/json-reference.json`, `.jsonreference`, `~/.jsonreference`) are never annotated, including in VS Code Diff Editors.

---

### 4.3. Configuration Files & Scope Precedence

#### Scope Hierarchy (Highest → Lowest Priority)
1. **Project `.vscode/json-reference.json`** *(highest priority)*
2. **Project `.jsonreference`** (at workspace root)
3. **Global config** (`~/.jsonreference` by default, configurable via `jsonReference.globalConfigFile`)

> **Resolution behavior:**
> - All existing config files in the hierarchy are loaded and merged.
> - **Enums:** If the same enum name exists in multiple scopes, entries from higher-priority scopes override lower-priority scopes (key-level merge, so project config can extend or override specific values of a global enum).
> - **Mappings:** Rules from higher-priority scopes are evaluated before lower-priority scopes. Within the same scope, more specific paths (exact path > wildcard `[*]`/`*` > recursive `$..`) win.
> - Users may also set `jsonReference.configFile` to point to a custom project config path (if set, it takes highest priority).
> - All config files support **JSONC** (comments and trailing commas).

#### Configuration Schema (v0.1 — Direct Key-Value Format)

Keep v0.1 dead simple: every enum is a flat `value -> meaning` string map.

```jsonc
{
  // Reusable enum definitions (flat key -> meaning map)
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
    "Permission": {
      "1": "Read",
      "2": "Write",
      "3": "Delete"
    }
  },

  // File + Path -> Enum mappings
  "mappings": [
    {
      // Glob patterns relative to workspace root (defaults to all supported files if omitted)
      "fileMatch": ["data/orders/**/*.json", "data/orders/**/*.yaml", "data/orders/**/*.yml"],
      "paths": {
        "$.status": "OrderStatus",
        "$.items[*].status": "OrderStatus",
        "$.permissions[*]": "Permission",
        "$.createdBy.role": "UserRole"
      }
    },
    {
      // Applies to all JSON/JSONC/YAML files in the project
      "fileMatch": ["**/*.json", "**/*.jsonc", "**/*.yaml", "**/*.yml"],
      "paths": {
        "$..orderStatus": "OrderStatus"
      }
    }
  ]
}
```

#### Supported Path Syntax

A clean, intuitive subset of JSONPath that works identically for JSON, JSONC, and YAML:

| Pattern | Meaning | Example Matches |
| --- | --- | --- |
| `$.status` (or `status`) | Exact path from document root | `status` at root |
| `$.orders[*].status` | Wildcard for any array element | `orders[0].status`, `orders[5].status` |
| `$.regions.*.status` | Wildcard for any single-level object key | `regions.vn.status`, `regions.us.status` |
| `$..status` | Recursive match for key `status` at any depth | `$.status`, `$.a.b[0].status` |
| `$.permissions[*]` | Each item inside an array | `permissions: [1, 2]` |

---

### 4.4. Ergonomic Path-to-Enum Workflow

1. **Bind Current Path to Enum…** *(Right-click context menu, Quick Fix, or Command Palette)*:
   - Place the cursor on any value in a JSON, JSONC, or YAML file (e.g., `1` at `orders[2].status`).
   - The extension inspects the AST at the cursor and presents smart path candidates in a QuickPick:
     1. `$.orders[*].status` *(Recommended — matches all array items)*
     2. `$..status` *(Matches `status` at any depth)*
     3. `$.orders[2].status` *(Exact path)*
   - Choose `fileMatch` scope:
     1. Current file (e.g. `data/orders/sample.json`)
     2. All files in current folder (e.g. `data/orders/*.json`)
     3. All JSON/YAML files (`**/*.{json,jsonc,yaml,yml}`)
   - Pick an existing enum or select **`+ Create new enum…`** to define one inline.
   - Choose target config file if both exist (defaults to `.vscode/json-reference.json` if present, else `.jsonreference`, or creates `.vscode/json-reference.json` / `.jsonreference` per user choice).
   - Writes the update while preserving JSONC comments and immediately refreshes inline hints.

2. **Copy Path at Cursor (`JSON Reference: Copy Path`)**:
   - Copies the normalized path (`$.orders[*].status` or exact path) to the clipboard.

3. **JSON Schema Validation for Config Files**:
   - Registers `jsonValidation` in `package.json` for `.vscode/json-reference.json` and `.jsonreference` so users get schema validation and IntelliSense when editing config files manually.

---

### 4.5. Autocomplete, Hover & Commands (MVP v0.1)

- **Autocomplete (`CompletionItemProvider`):**
  - Triggered when editing a value at any mapped path in JSON, JSONC, or YAML.
  - Lists all defined enum values for that path, showing the human-readable meaning in `detail` / `documentation` and fuzzy-searchable by **both value and meaning** (`filterText: "${value} ${meaning}"`).
  - Formats the inserted text appropriately for the language and value type:
    - JSON/JSONC: inserts numeric/boolean literals unquoted when appropriate (or strings quoted) and avoids double quotes when already inside a string literal.
    - YAML: inserts clean scalar values.
- **Hover (`HoverProvider`):**
  - Hovering over a matched enum value shows:
    - Enum name (`OrderStatus`)
    - Raw value & full meaning (untruncated)
    - Matched path rule & config scope (`.vscode/json-reference.json` / `.jsonreference` / Global)
    - Clickable **"Open Definition"** link jumping directly to the enum in the config file.
- **Status Bar Indicator:**
  - Shows active state (or toggle shortcut) when viewing a JSON/JSONC/YAML file.
- **Auto-Reload (3-Layer Watcher):**
  - Automatically reloads when any project/global config file changes on disk, on save, or when VS Code regains window focus.
- **Commands:**
  - `JSON Reference: Bind Current Path to Enum…`
  - `JSON Reference: Copy Path`
  - `JSON Reference: Toggle Inline Descriptions`
  - `JSON Reference: Open Project Config File`
  - `JSON Reference: Open Global Config File`
  - `JSON Reference: Browse All Enums`
  - `JSON Reference: Reload Configuration`

---

### 4.6. Phase 2 / Future Enhancements (Post-v0.1)

- **External `$ref` Enum Sources:** Reference external JSON/YAML files with `keyField` / `labelField` (reusing `vscode-uuid-reference`'s auto-detection & incremental `SourceCache`).
- **Rich Enum Metadata:** Support `{ "label": "...", "description": "..." }` for extended hover docs.
- **Object Key Enums (`$key`):** Resolve enum meanings when the enum value is an object key (e.g. `"byStatus": { "1": { ... } }`).
- **Unknown Value Diagnostics & Quick Fix:** Optional warning squiggle when a value is not in the enum, with a Quick Fix to add it to the config.
- **Bitmask / Flag Enums:** Decode bitwise flags (e.g., `5` → `Read | Exec`).
- **Import from Existing Definitions:** Import enums from JSON Schema, OpenAPI, or TypeScript `enum` files.
- **Inlay Hints Mode:** Optional `InlayHintsProvider` display mode alongside end-of-line decorations.

---

## 5. Technical Architecture

Follows the **Pure Core Modules + Thin VS Code Adapter** architecture from `vscode-uuid-reference`, ensuring all core logic is unit-testable in pure Node without a VS Code host.

> **Engineering Convention:** All source code, comments, JSDoc, test descriptions, and documentation MUST be written in **English**.

```text
src/
├── parsers/
│   ├── types.ts        # Shared DocumentNode, PathSegment, Range types (pure)
│   ├── jsonParser.ts   # Fault-tolerant JSON/JSONC parser via jsonc-parser (pure)
│   └── yamlParser.ts   # Fault-tolerant YAML parser via yaml v2 (pure)
├── pathMatcher.ts      # Path pattern compiler & matcher + glob fileMatch (pure)
├── enumRegistry.ts     # Merge project (.vscode/json-reference.json > .jsonreference) & global configs (pure)
├── annotate.ts         # Build per-line inline text `// Pending // Administrator` (pure)
├── config.ts           # Settings, config file resolution, scope precedence
├── configEditor.ts     # Comment-preserving JSONC updates for Bind Path command
├── sourceCache.ts      # Incremental mtime/size + SHA-256 cache (reused from vscode-uuid-reference)
├── watcher.ts          # 3-layer file watcher (reused from vscode-uuid-reference)
├── inline.ts           # Viewport-only debounced inline decorator (reused/adapted)
├── hover.ts            # HoverProvider for JSON/JSONC/YAML enum values
├── completion.ts       # CompletionItemProvider for JSON/JSONC/YAML enum values
└── extension.ts        # Activation, commands, menus, status bar, providers
schemas/
└── json-reference.schema.json   # JSON Schema for .vscode/json-reference.json & .jsonreference
scripts/
├── test-core.js        # Pure-Node unit tests (parsers, pathMatcher, enumRegistry, annotate)
└── smoke-activate.js   # Extension smoke tests with minimal vscode API mock
```

### 5.1. Dependencies & Performance Budget
- **Runtime dependencies (minimal, zero transitive bloat):**
  - `jsonc-parser` (Microsoft, ~15KB) — fault-tolerant JSON/JSONC AST parsing + comment-preserving JSONC edits.
  - `yaml` (v2, zero dependencies) — fault-tolerant YAML AST parsing with exact source offsets.
- **Activation Events:** `onLanguage:json`, `onLanguage:jsonc`, `onLanguage:yaml`.
- **Safety Limits:**
  - `maxFileSizeKb`: default `5120` (5 MB).
  - `MAX_ANNOTATED_LINE_LENGTH`: `2000` characters.
  - Per-document AST cache keyed by `(uri, document.version)`.

### 5.2. Extension Settings (`contributes.configuration`)

| Setting | Default | Description |
| --- | --- | --- |
| `jsonReference.configFile` | `""` | Optional custom project config file path (overrides default `.vscode/json-reference.json` & `.jsonreference` lookup). |
| `jsonReference.globalConfigFile` | `~/.jsonreference` | Path to the global config file. |
| `jsonReference.inline.enabled` | `true` | Enable or disable end-of-line inline enum annotations. |
| `jsonReference.inline.itemFormat` | `// {meaning}` | Template for each inline annotation (`{meaning}`, `{value}`, `{enum}`). |
| `jsonReference.inline.separator` | `" "` | Separator between multiple annotations on the same line. |
| `jsonReference.inline.deduplicateOnLine` | `true` | Avoid repeating identical enum meanings on the same line. |
| `jsonReference.inline.maxPerLine` | `4` | Maximum number of enum annotations shown per line. |
| `jsonReference.inline.maxLength` | `50` | Maximum character length of each meaning before truncation (`…`). |
| `jsonReference.hover.enabled` | `true` | Show enum details on hover. |
| `jsonReference.completion.enabled` | `true` | Enable enum value autocomplete at mapped paths. |
| `jsonReference.maxFileSizeKb` | `5120` | Maximum document size (KB) to parse for enum annotations. |
