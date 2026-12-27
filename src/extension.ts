/**
 * Extension entrypoint for `vscode-json-reference`.
 * Wires configuration loading (project & global scopes), 3-layer file watching,
 * inline decorations, hover tooltips, enum autocomplete, status bar, and commands.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { EnumCompletionProvider } from './completion';
import {
    ConfigLayerDescriptor,
    ROOT_CONFIG_REL,
    VSCODE_CONFIG_REL,
    collectConfigLayers,
    globalConfigPath,
    inlineDeduplicateOnLine,
    inlineEnabled,
    inlineIndexItemFormat,
    inlineItemFormat,
    inlineMaxLength,
    inlineMaxPerLine,
    inlineMultiItemFormat,
    inlineSeparator,
    toDocumentRelativePath,
    toggleInline,
    workspaceRoot,
} from './config';
import {
    DEFAULT_CONFIG_TEMPLATE,
    parseIndexLabelsInput,
    upsertBindingInConfig,
} from './configEditor';
import { DocumentAstCache } from './documentCache';
import { ConfigLayerInput, EnumLookupMode, EnumRegistry } from './enumRegistry';
import { EnumHoverProvider } from './hover';
import { InlineDecorator, makeFileMatcher } from './inline';
import {
    buildCandidatePaths,
    formatExactPath,
    formatWildcardPath,
    getCursorContext,
    isSupportedLanguage,
    resolveBindablePath,
} from './parsers';
import { SourceCache } from './sourceCache';
import { LayeredWatcher } from './watcher';

const DOCUMENT_SELECTOR: vscode.DocumentSelector = [
    { language: 'json' },
    { language: 'jsonc' },
    { language: 'yaml' },
];

export function activate(context: vscode.ExtensionContext): void {
    const output = vscode.window.createOutputChannel('JSON Reference');
    const sourceCache = new SourceCache();
    const astCache = new DocumentAstCache();

    let registry = new EnumRegistry();
    let activeLayers: ConfigLayerDescriptor[] = [];

    const isConfigFile = makeFileMatcher(() => activeLayers.map(l => l.filePath));

    // Status bar indicator shown when editing JSON, JSONC, or YAML files.
    const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
    statusBar.command = 'jsonReference.toggleInline';

    function updateStatusBar(): void {
        const editor = vscode.window.activeTextEditor;
        if (!editor || !isSupportedLanguage(editor.document.languageId)) {
            statusBar.hide();
            return;
        }
        const enabled = inlineEnabled();
        const icon = enabled ? '$(eye)' : '$(eye-closed)';
        statusBar.text = `${icon} JSON Ref (${registry.enumCount})`;
        statusBar.tooltip = enabled
            ? `JSON Reference: ${registry.enumCount} enum(s), ${registry.ruleCount} rule(s) — click to hide inline annotations`
            : 'JSON Reference: inline annotations hidden — click to show';
        statusBar.show();
    }

    const inlineDecorator = new InlineDecorator({
        getRegistry: () => registry,
        astCache,
        isSkippedFile: isConfigFile,
        enabled: inlineEnabled,
        options: () => ({
            itemFormat: inlineItemFormat(),
            multiItemFormat: inlineMultiItemFormat(),
            indexItemFormat: inlineIndexItemFormat(),
            separator: inlineSeparator(),
            deduplicateOnLine: inlineDeduplicateOnLine(),
            maxPerLine: inlineMaxPerLine(),
            maxLength: inlineMaxLength(),
        }),
    });

    async function reloadConfigs(force = false, silent = true): Promise<void> {
        activeLayers = collectConfigLayers();
        const watchPaths = activeLayers.map(l => l.filePath);
        watcher.watch(watchPaths);
        sourceCache.prune(watchPaths);

        const loadedLayers: ConfigLayerInput[] = [];
        let anyChanged = force;

        for (const layer of activeLayers) {
            const res = await sourceCache.load(layer.filePath, force);
            if (res.warning) {
                output.appendLine(`[warn] ${res.warning}`);
            }
            if (res.changed) {
                anyChanged = true;
            }
            if (res.exists && res.text !== undefined) {
                loadedLayers.push({
                    filePath: layer.filePath,
                    scope: layer.scope,
                    priority: layer.priority,
                    text: res.text,
                });
            }
        }

        if (!anyChanged && registry.enumCount > 0) {
            return;
        }

        registry = new EnumRegistry(loadedLayers);
        for (const warn of registry.warnings) {
            output.appendLine(`[warn] ${warn}`);
        }

        inlineDecorator.refreshAll();
        updateStatusBar();

        if (!silent) {
            vscode.window.showInformationMessage(
                `JSON Reference reloaded: ${registry.enumCount} enum(s), ${registry.ruleCount} rule(s).`
            );
        }
    }

    const watcher = new LayeredWatcher(
        () => {
            void reloadConfigs(false, true);
        },
        () => {
            void reloadConfigs(false, true);
        }
    );

    const hoverProvider = new EnumHoverProvider(
        () => registry,
        astCache,
        isConfigFile
    );

    const completionProvider = new EnumCompletionProvider(
        () => registry,
        astCache,
        isConfigFile
    );

    async function openOrCreateConfigFile(targetPath: string): Promise<void> {
        if (!fs.existsSync(targetPath)) {
            await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
            await fs.promises.writeFile(targetPath, DEFAULT_CONFIG_TEMPLATE, 'utf8');
            await reloadConfigs(true, true);
        }
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(targetPath));
        await vscode.window.showTextDocument(doc);
    }

    /** Picks the target project config file, preferring `.vscode/json-reference.json` if present. */
    function resolveDefaultProjectConfigTarget(): string | undefined {
        const root = workspaceRoot();
        if (!root) {
            return undefined;
        }
        const vscodePath = path.join(root, VSCODE_CONFIG_REL);
        const rootPath = path.join(root, ROOT_CONFIG_REL);
        if (fs.existsSync(vscodePath)) {
            return vscodePath;
        }
        if (fs.existsSync(rootPath)) {
            return rootPath;
        }
        return rootPath;
    }

    // --- Commands ---

    const cmdBindPath = vscode.commands.registerCommand('jsonReference.bindPath', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor || !isSupportedLanguage(editor.document.languageId)) {
            vscode.window.showInformationMessage('Open a JSON, JSONC, or YAML file to bind a path.');
            return;
        }

        const doc = editor.document;
        if (!isSupportedLanguage(doc.languageId)) {
            vscode.window.showInformationMessage('Open a JSON, JSONC, or YAML file to bind a path.');
            return;
        }
        const offset = doc.offsetAt(editor.selection.active);
        const parsed = astCache.get(doc);
        const ctx = getCursorContext(doc.getText(), offset, doc.languageId, parsed);
        if (!ctx || ctx.path.length === 0) {
            vscode.window.showWarningMessage('Could not determine a JSON/YAML path at the cursor.');
            return;
        }

        const bindTarget = resolveBindablePath(parsed, ctx.path, ctx.node);

        // Step 1: Pick path pattern.
        const candidates = buildCandidatePaths(bindTarget.path);
        const pickedPath = await vscode.window.showQuickPick(
            candidates.map(c => ({ label: c.pattern, description: c.description })),
            { placeHolder: 'Select the path pattern to bind' }
        );
        if (!pickedPath) {
            return;
        }

        // Step 1b: For array elements (or array property keys), ask whether to map by value or by 0-based index.
        let lookupBy: EnumLookupMode = 'value';
        const isArrayElement = bindTarget.isArrayElement || pickedPath.label.endsWith(']');
        if (isArrayElement) {
            const isBooleanElem = typeof bindTarget.node?.value === 'boolean';
            const indexOption = {
                label: 'By index (by: "index")',
                description: isBooleanElem
                    ? 'Recommended — map 0-based positions (e.g. [true, false] -> Clamp: true // UnClamp: false)'
                    : 'Map 0-based array positions (0, 1, 2…) to names',
                mode: 'index' as EnumLookupMode,
            };
            const valueOption = {
                label: 'By value (by: "value")',
                description: 'Map each element value to a meaning (e.g. [1, 2] -> Read // Write)',
                mode: 'value' as EnumLookupMode,
            };
            const modeChoices = isBooleanElem ? [indexOption, valueOption] : [valueOption, indexOption];
            const pickedMode = await vscode.window.showQuickPick(modeChoices, {
                placeHolder: 'How should array elements be mapped to the enum?',
            });
            if (!pickedMode) {
                return;
            }
            lookupBy = pickedMode.mode;
        }

        // Step 2: Pick fileMatch scope.
        const relFile = toDocumentRelativePath(doc);
        const dir = path.posix.dirname(relFile);
        const ext = path.posix.extname(relFile) || '.json';
        const fileMatchOptions = [
            { label: relFile, description: 'Current file only' },
            ...(dir && dir !== '.'
                ? [{ label: `${dir}/*${ext}`, description: `All ${ext} files in ${dir}/` }]
                : []),
            { label: '**/*.{json,jsonc,yaml,yml}', description: 'All JSON, JSONC, and YAML files' },
        ];
        const pickedFileMatch = await vscode.window.showQuickPick(fileMatchOptions, {
            placeHolder: 'Select which files this rule applies to',
        });
        if (!pickedFileMatch) {
            return;
        }

        // Step 3: Pick existing enum or create a new one.
        const existingEnums = registry.allEnums();
        const enumPickItems: Array<vscode.QuickPickItem & { isCreateNew?: boolean }> = [
            ...existingEnums.map(e => ({
                label: e.name,
                description: `${e.entries.size} value(s)`,
            })),
            {
                label: '$(add) Create new enum…',
                description: 'Define a new enum dictionary in your config file',
                isCreateNew: true,
            },
        ];
        const pickedEnum = await vscode.window.showQuickPick(enumPickItems, {
            placeHolder: 'Select an enum to bind to this path',
        });
        if (!pickedEnum) {
            return;
        }

        let enumName = pickedEnum.label;
        let newEnumEntries: Record<string, string> | undefined;

        if (pickedEnum.isCreateNew) {
            const nameInput = await vscode.window.showInputBox({
                prompt:
                    lookupBy === 'index'
                        ? 'Enter a name for the new index-based enum (e.g. Operation)'
                        : 'Enter a name for the new enum (e.g. OrderStatus)',
                validateInput: v => {
                    const trimmed = v.trim();
                    if (!trimmed) {
                        return 'Enum name cannot be empty';
                    }
                    if (registry.getEnum(trimmed)) {
                        return `Enum "${trimmed}" already exists. Pick a different name or select it from the list.`;
                    }
                    return undefined;
                },
            });
            if (!nameInput) {
                return;
            }
            enumName = nameInput.trim();

            if (lookupBy === 'index') {
                const labelsInput = await vscode.window.showInputBox({
                    prompt: `Enter comma-separated names for ${enumName} starting at index 0`,
                    placeHolder: 'e.g. Clamp, UnClamp, Blow, Move',
                    validateInput: v =>
                        Object.keys(parseIndexLabelsInput(v)).length > 0
                            ? undefined
                            : 'Enter at least one name (comma-separated)',
                });
                if (labelsInput === undefined) {
                    return;
                }
                newEnumEntries = parseIndexLabelsInput(labelsInput);
            } else {
                const currentValKey = ctx.node?.valueKey ?? '1';
                const meaningInput = await vscode.window.showInputBox({
                    prompt: `Enter meaning for "${currentValKey}" in ${enumName}`,
                    placeHolder: 'e.g. Pending',
                });
                if (meaningInput === undefined) {
                    return;
                }
                newEnumEntries = {
                    [currentValKey]: meaningInput.trim() || currentValKey,
                };
            }
        }

        // Step 4: Pick target config file.
        const root = workspaceRoot();
        const globalPath = globalConfigPath();
        const targetOptions: Array<{ label: string; description: string; filePath: string }> = [];
        if (root) {
            const vscodeCfg = path.join(root, VSCODE_CONFIG_REL);
            const rootCfg = path.join(root, ROOT_CONFIG_REL);
            targetOptions.push({
                label: VSCODE_CONFIG_REL,
                description: fs.existsSync(vscodeCfg)
                    ? 'Project (highest priority — exists)'
                    : 'Project (highest priority — create)',
                filePath: vscodeCfg,
            });
            targetOptions.push({
                label: ROOT_CONFIG_REL,
                description: fs.existsSync(rootCfg)
                    ? 'Project root (shareable via Git — exists)'
                    : 'Project root (shareable via Git — create)',
                filePath: rootCfg,
            });
        }
        if (globalPath) {
            targetOptions.push({
                label: globalPath,
                description: 'Global config (all projects)',
                filePath: globalPath,
            });
        }

        if (targetOptions.length === 0) {
            vscode.window.showErrorMessage('Cannot determine a target config file.');
            return;
        }

        const pickedTarget =
            targetOptions.length === 1
                ? targetOptions[0]
                : await vscode.window.showQuickPick(targetOptions, {
                      placeHolder: 'Save binding to which config file?',
                  });
        if (!pickedTarget) {
            return;
        }

        const existingText = fs.existsSync(pickedTarget.filePath)
            ? await fs.promises.readFile(pickedTarget.filePath, 'utf8')
            : '';

        let updatedText: string;
        try {
            updatedText = upsertBindingInConfig({
                existingText,
                fileMatch: pickedFileMatch.label,
                pathPattern: pickedPath.label,
                enumName,
                lookupBy,
                newEnumEntries,
            });
        } catch (err) {
            vscode.window.showErrorMessage((err as Error).message);
            return;
        }

        await fs.promises.mkdir(path.dirname(pickedTarget.filePath), { recursive: true });
        await fs.promises.writeFile(pickedTarget.filePath, updatedText, 'utf8');
        await reloadConfigs(true, true);

        const modeNote = lookupBy === 'index' ? ' (by index)' : '';
        vscode.window.showInformationMessage(
            `Bound ${pickedPath.label} → ${enumName}${modeNote} in ${pickedTarget.label}`
        );
    });

    const cmdCopyPath = vscode.commands.registerCommand('jsonReference.copyPath', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor || !isSupportedLanguage(editor.document.languageId)) {
            vscode.window.showInformationMessage('Open a JSON, JSONC, or YAML file to copy a path.');
            return;
        }
        const doc = editor.document;
        if (!isSupportedLanguage(doc.languageId)) {
            vscode.window.showInformationMessage('Open a JSON, JSONC, or YAML file to copy a path.');
            return;
        }
        const offset = doc.offsetAt(editor.selection.active);
        const parsed = astCache.get(doc);
        const ctx = getCursorContext(doc.getText(), offset, doc.languageId, parsed);
        if (!ctx || ctx.path.length === 0) {
            vscode.window.showWarningMessage('No JSON/YAML path found at cursor.');
            return;
        }
        const exact = formatExactPath(ctx.path);
        const wildcard = formatWildcardPath(ctx.path);
        const toCopy = exact === wildcard ? exact : wildcard;
        await vscode.env.clipboard.writeText(toCopy);
        vscode.window.showInformationMessage(`Copied path: ${toCopy}`);
    });

    const cmdToggleInline = vscode.commands.registerCommand('jsonReference.toggleInline', async () => {
        const next = await toggleInline();
        inlineDecorator.refreshAll();
        updateStatusBar();
        vscode.window.showInformationMessage(
            `JSON Reference inline annotations ${next ? 'enabled' : 'disabled'}.`
        );
    });

    const cmdOpenProjectConfig = vscode.commands.registerCommand(
        'jsonReference.openProjectConfig',
        async () => {
            const target = resolveDefaultProjectConfigTarget();
            if (!target) {
                vscode.window.showWarningMessage('Open a workspace folder to edit the project config file.');
                return;
            }
            await openOrCreateConfigFile(target);
        }
    );

    const cmdOpenGlobalConfig = vscode.commands.registerCommand(
        'jsonReference.openGlobalConfig',
        async () => {
            const target = globalConfigPath();
            if (!target) {
                vscode.window.showWarningMessage('Could not resolve global config file path.');
                return;
            }
            await openOrCreateConfigFile(target);
        }
    );

    const cmdBrowseEnums = vscode.commands.registerCommand('jsonReference.browseEnums', async () => {
        const all = registry.allEnums();
        if (all.length === 0) {
            vscode.window.showInformationMessage(
                'No enums configured yet. Run "JSON Reference: Open Project Config File" to add enums.'
            );
            return;
        }

        const items = all.flatMap(e =>
            [...e.entries.values()].map(entry => ({
                label: `${e.name} · ${entry.valueKey}`,
                description: entry.meaning,
                detail: `${path.basename(entry.location.filePath)}:${entry.location.line + 1}`,
                location: entry.location,
            }))
        );

        const picked = await vscode.window.showQuickPick(items, {
            placeHolder: 'Search all configured enums by name, value, or meaning',
            matchOnDescription: true,
            matchOnDetail: true,
        });
        if (picked) {
            await vscode.commands.executeCommand(
                'jsonReference.openDefinition',
                picked.location.filePath,
                picked.location.line
            );
        }
    });

    const cmdReload = vscode.commands.registerCommand('jsonReference.reload', async () => {
        await reloadConfigs(true, false);
    });

    const cmdOpenDefinition = vscode.commands.registerCommand(
        'jsonReference.openDefinition',
        async (filePath: string, line = 0) => {
            if (!filePath || !fs.existsSync(filePath)) {
                return;
            }
            const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
            const editor = await vscode.window.showTextDocument(doc);
            const pos = new vscode.Position(Math.max(0, line), 0);
            editor.selection = new vscode.Selection(pos, pos);
            editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
        }
    );

    context.subscriptions.push(
        output,
        astCache,
        statusBar,
        inlineDecorator,
        watcher,
        vscode.languages.registerHoverProvider(DOCUMENT_SELECTOR, hoverProvider),
        vscode.languages.registerCompletionItemProvider(
            DOCUMENT_SELECTOR,
            completionProvider,
            '"',
            ':',
            ' ',
            '[',
            ','
        ),
        vscode.window.onDidChangeActiveTextEditor(() => updateStatusBar()),
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('jsonReference')) {
                void reloadConfigs(true, true);
            }
        }),
        cmdBindPath,
        cmdCopyPath,
        cmdToggleInline,
        cmdOpenProjectConfig,
        cmdOpenGlobalConfig,
        cmdBrowseEnums,
        cmdReload,
        cmdOpenDefinition
    );

    // Initial load.
    void reloadConfigs(true, true);
}

export function deactivate(): void {
    // Disposables are cleaned up automatically via context.subscriptions.
}
