# Development

Developer guide for building, testing, and packaging **JSON Reference**.

## Setup & Scripts

```bash
npm install
npm run compile   # tsc -> out/
npm run watch     # incremental compile
npm test          # pure-Node unit tests + extension smoke tests
npm run package   # build vscode-json-reference-<version>.vsix
```

## Running Locally

1. Open this repository in VS Code.
2. Run `npm install`.
3. Press `F5` to launch an Extension Development Host.
4. Copy `samples/.jsonreference` to the workspace root (or configure `jsonReference.configFile`) and open `samples/orders.json` or `samples/orders.yaml`.

## Testing

`npm test` runs two pure-Node suites (no VS Code instance required):

- `scripts/test-core.js` — unit tests for JSON/JSONC/YAML parsers, path & glob matchers, multi-scope enum registry, inline line annotation (including multi-enum lines and minified-line skipping), comment-preserving config editing, and `SourceCache`.
- `scripts/smoke-activate.js` — loads the compiled extension against a minimal `vscode` API mock and verifies activation, config precedence (`.vscode/json-reference.json` > `.jsonreference`), JSON/YAML inline decorations, hover, autocomplete, and registered commands.
