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

## Publishing

### Automated via GitHub Actions (Trusted Publishing / OIDC — recommended)
[`.github/workflows/release.yml`](.github/workflows/release.yml) builds, tests, packages, and publishes to both **VS Code Marketplace** and **Open VSX** without long-lived tokens:

1. One-time setup on **VS Code Marketplace** (`https://marketplace.visualstudio.com/manage/publishers/khoand7`) and **Open VSX** (`https://open-vsx.org/`): register a **Trusted Publishing** policy pointing to:
   - Owner: `khoand7`
   - Repository: `vscode-json-reference`
   - Workflow filename: `release.yml`
2. Bump `version` in `package.json`, update `CHANGELOG.md`, commit, and push a version tag:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```
   You can also trigger the workflow manually from the GitHub **Actions** tab (**Run workflow**).

### Manual Publishing
- **VS Code Marketplace**: upload the `.vsix` at https://marketplace.visualstudio.com/manage (or run `npx --yes @vscode/vsce publish`).
- **Open VSX**: upload at https://open-vsx.org/user-settings/extensions (or run `npx --yes ovsx publish vscode-json-reference-0.1.0.vsix -p <OPEN_VSX_TOKEN>`).
