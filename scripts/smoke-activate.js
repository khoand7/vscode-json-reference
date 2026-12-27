/**
 * Extension smoke test using a minimal `vscode` API mock (pure Node, no VS Code host required).
 * Verifies activation, config precedence (.vscode/json-reference.json > .jsonreference),
 * inline decorations for JSON and YAML, hover tooltips, enum autocomplete, and all commands.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');

async function run() {
    console.log('Running extension smoke tests...');

    const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'vscode-json-ref-smoke-'));
    const vscodeDir = path.join(tmpRoot, '.vscode');
    await fs.promises.mkdir(vscodeDir, { recursive: true });

    // Create both `.jsonreference` and `.vscode/json-reference.json` to verify precedence.
    await fs.promises.writeFile(
        path.join(tmpRoot, '.jsonreference'),
        JSON.stringify(
            {
                enums: {
                    OrderStatus: { '1': 'Root Pending', '2': 'Paid' },
                    UserRole: { ADM: 'Administrator', VWR: 'Viewer' },
                    Operation: { '0': 'Clamp', '1': 'UnClamp', '2': 'Blow', '3': 'Move' },
                },
                mappings: [
                    {
                        fileMatch: ['**/*.{json,jsonc,yaml,yml}'],
                        paths: {
                            '$.status': 'OrderStatus',
                            '$.orders[*].status': 'OrderStatus',
                            '$.orders[*].role': 'UserRole',
                            '$.operation[*]': { enum: 'Operation', by: 'index' },
                        },
                    },
                ],
            },
            null,
            2
        ),
        'utf8'
    );

    await fs.promises.writeFile(
        path.join(vscodeDir, 'json-reference.json'),
        JSON.stringify(
            {
                enums: {
                    OrderStatus: { '1': 'Pending' },
                },
            },
            null,
            2
        ),
        'utf8'
    );

    const registeredCommands = new Map();
    const hoverProviders = [];
    const completionProviders = [];
    const appliedDecorations = new Map();
    const settings = {
        configFile: '',
        globalConfigFile: path.join(tmpRoot, 'nonexistent-global.jsonreference'),
        'inline.enabled': true,
        'inline.itemFormat': '// {meaning}',
        'inline.separator': ' ',
        'inline.deduplicateOnLine': true,
        'inline.maxPerLine': 4,
        'inline.maxLength': 50,
        'hover.enabled': true,
        'completion.enabled': true,
        maxFileSizeKb: 5120,
    };

    class Position {
        constructor(line, character) {
            this.line = line;
            this.character = character;
        }
    }
    class Range {
        constructor(start, end, endLine, endChar) {
            if (typeof start === 'number') {
                this.start = new Position(start, end);
                this.end = new Position(endLine, endChar);
            } else {
                this.start = start;
                this.end = end;
            }
        }
    }
    class Selection extends Range {
        constructor(anchor, active) {
            super(anchor, active);
            this.anchor = anchor;
            this.active = active;
        }
    }
    class MarkdownString {
        constructor() {
            this.value = '';
            this.isTrusted = false;
        }
        appendMarkdown(s) {
            this.value += s;
            return this;
        }
    }
    class Hover {
        constructor(contents, range) {
            this.contents = contents;
            this.range = range;
        }
    }
    class CompletionItem {
        constructor(label, kind) {
            this.label = label;
            this.kind = kind;
        }
    }
    class ThemeColor {
        constructor(id) {
            this.id = id;
        }
    }
    class RelativePattern {
        constructor(base, pattern) {
            this.base = base;
            this.pattern = pattern;
        }
    }

    function makeDoc(fsPath, languageId, text, scheme = 'file') {
        const lines = text.split('\n');
        const lineStarts = [0];
        for (let i = 0; i < text.length; i++) {
            if (text[i] === '\n') {
                lineStarts.push(i + 1);
            }
        }
        const uriFsPath = scheme === 'git' ? `${fsPath}.git` : fsPath;
        return {
            uri: { scheme, fsPath: uriFsPath, path: uriFsPath, toString: () => `${scheme}://${uriFsPath}` },
            fileName: uriFsPath,
            languageId,
            version: 1,
            lineCount: lines.length,
            getText: () => text,
            lineAt: l => ({
                text: lines[l],
                range: new Range(l, 0, l, lines[l].length),
            }),
            offsetAt: pos => lineStarts[pos.line] + pos.character,
            positionAt: offset => {
                let line = 0;
                for (let i = 0; i < lineStarts.length; i++) {
                    if (lineStarts[i] <= offset) {
                        line = i;
                    }
                }
                return new Position(line, offset - lineStarts[line]);
            },
        };
    }

    const jsonText = `{\n  "status": 1,\n  "orders": [\n    { "status": 2, "role": "ADM" }\n  ],\n  "operation": [true, false, true, false]\n}`;
    const yamlText = `status: 1\norders:\n  - status: 2\n    role: ADM\noperation: [true, false, true, false]\n`;

    const jsonDoc = makeDoc(path.join(tmpRoot, 'orders.json'), 'json', jsonText);
    const yamlDoc = makeDoc(path.join(tmpRoot, 'orders.yaml'), 'yaml', yamlText);
    const gitDiffDoc = makeDoc(path.join(tmpRoot, 'orders.json'), 'json', jsonText, 'git');
    const gitDiffConfigDoc = makeDoc(path.join(tmpRoot, '.jsonreference'), 'jsonc', jsonText, 'git');

    const makeEditor = doc => ({
        document: doc,
        visibleRanges: [new Range(0, 0, doc.lineCount - 1, 0)],
        selection: new Selection(new Position(1, 12), new Position(1, 12)),
        setDecorations: (_type, decs) => {
            appliedDecorations.set(doc.uri.toString(), decs);
        },
        revealRange: () => {},
    });

    const jsonEditor = makeEditor(jsonDoc);
    const yamlEditor = makeEditor(yamlDoc);
    const gitDiffEditor = makeEditor(gitDiffDoc);
    const gitDiffConfigEditor = makeEditor(gitDiffConfigDoc);

    let clipboardText = '';
    const noopDisposable = () => ({ dispose: () => {} });

    const vscodeMock = {
        Position,
        Range,
        Selection,
        MarkdownString,
        Hover,
        CompletionItem,
        CompletionItemKind: { EnumMember: 19 },
        ThemeColor,
        RelativePattern,
        StatusBarAlignment: { Right: 2 },
        ConfigurationTarget: { Global: 1 },
        DecorationRangeBehavior: { ClosedClosed: 1 },
        TextEditorRevealType: { InCenter: 1 },
        Uri: { file: p => ({ scheme: 'file', fsPath: p, toString: () => `file://${p}` }) },
        env: {
            clipboard: {
                writeText: async t => {
                    clipboardText = t;
                },
            },
        },
        workspace: {
            workspaceFolders: [{ uri: { fsPath: tmpRoot } }],
            getConfiguration: () => ({
                get: (k, def) => (k in settings ? settings[k] : def),
                update: async (k, v) => {
                    settings[k] = v;
                },
            }),
            createFileSystemWatcher: () => ({
                onDidChange: noopDisposable,
                onDidCreate: noopDisposable,
                onDidDelete: noopDisposable,
                dispose: () => {},
            }),
            onDidSaveTextDocument: noopDisposable,
            onDidChangeTextDocument: noopDisposable,
            onDidCloseTextDocument: noopDisposable,
            onDidChangeConfiguration: noopDisposable,
            openTextDocument: async uri => makeDoc(uri.fsPath, 'jsonc', ''),
        },
        window: {
            visibleTextEditors: [jsonEditor, yamlEditor, gitDiffEditor, gitDiffConfigEditor],
            activeTextEditor: jsonEditor,
            createOutputChannel: () => ({ appendLine: () => {}, dispose: () => {} }),
            createStatusBarItem: () => ({ show: () => {}, hide: () => {}, dispose: () => {} }),
            createTextEditorDecorationType: () => ({ dispose: () => {} }),
            onDidChangeVisibleTextEditors: noopDisposable,
            onDidChangeActiveTextEditor: noopDisposable,
            onDidChangeTextEditorVisibleRanges: noopDisposable,
            onDidChangeWindowState: noopDisposable,
            showInformationMessage: () => {},
            showWarningMessage: () => {},
            showErrorMessage: () => {},
            showQuickPick: async () => undefined,
            showInputBox: async () => undefined,
            showTextDocument: async () => jsonEditor,
        },
        languages: {
            registerHoverProvider: (_sel, provider) => {
                hoverProviders.push(provider);
                return noopDisposable();
            },
            registerCompletionItemProvider: (_sel, provider) => {
                completionProviders.push(provider);
                return noopDisposable();
            },
        },
        commands: {
            registerCommand: (id, cb) => {
                registeredCommands.set(id, cb);
                return noopDisposable();
            },
            executeCommand: async (id, ...args) => {
                const cb = registeredCommands.get(id);
                if (cb) {
                    return cb(...args);
                }
            },
        },
    };

    const origLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'vscode') {
            return vscodeMock;
        }
        return origLoad.apply(this, arguments);
    };

    try {
        const ext = require('../out/extension');
        const subscriptions = [];
        ext.activate({ subscriptions });

        // Wait briefly for initial async config load.
        await new Promise(resolve => setTimeout(resolve, 100));

        // 1. Verify all 8 commands are registered.
        const expectedCommands = [
            'jsonReference.bindPath',
            'jsonReference.copyPath',
            'jsonReference.toggleInline',
            'jsonReference.openProjectConfig',
            'jsonReference.openGlobalConfig',
            'jsonReference.browseEnums',
            'jsonReference.reload',
            'jsonReference.openDefinition',
        ];
        for (const cmd of expectedCommands) {
            assert.ok(registeredCommands.has(cmd), `Command ${cmd} should be registered`);
        }
        console.log('  ✓ All 8 commands registered');

        // 2. Verify JSON inline decorations (including .vscode/json-reference.json precedence, multi-key, & index-based array).
        const jsonDecs = appliedDecorations.get(jsonDoc.uri.toString()) || [];
        assert.strictEqual(jsonDecs.length, 3, 'Expected 3 annotated lines in orders.json');
        assert.strictEqual(jsonDecs[0].renderOptions.after.contentText, '// Pending');
        assert.strictEqual(jsonDecs[1].renderOptions.after.contentText, '// status: Paid // role: Administrator');
        assert.strictEqual(
            jsonDecs[2].renderOptions.after.contentText,
            '// Clamp: true // UnClamp: false // Blow: true // Move: false'
        );
        console.log('  ✓ JSON inline decorations verified (precedence + multi-key + index-based array)');

        // 3. Verify YAML inline decorations.
        const yamlDecs = appliedDecorations.get(yamlDoc.uri.toString()) || [];
        assert.strictEqual(yamlDecs.length, 4, 'Expected 4 annotated lines in orders.yaml');
        assert.strictEqual(yamlDecs[0].renderOptions.after.contentText, '// Pending');
        assert.strictEqual(yamlDecs[1].renderOptions.after.contentText, '// Paid');
        assert.strictEqual(yamlDecs[2].renderOptions.after.contentText, '// Administrator');
        assert.strictEqual(
            yamlDecs[3].renderOptions.after.contentText,
            '// Clamp: true // UnClamp: false // Blow: true // Move: false'
        );
        console.log('  ✓ YAML inline decorations verified');

        // 4. Verify Git Diff Editor (left pane with `git:` URI scheme) inline, hover, and skipped config.
        const gitDiffDecs = appliedDecorations.get(gitDiffDoc.uri.toString()) || [];
        assert.strictEqual(gitDiffDecs.length, 3, 'Expected 3 annotated lines in Git Diff left pane');
        assert.strictEqual(gitDiffDecs[0].renderOptions.after.contentText, '// Pending');
        assert.strictEqual(gitDiffDecs[1].renderOptions.after.contentText, '// status: Paid // role: Administrator');
        assert.strictEqual(
            gitDiffDecs[2].renderOptions.after.contentText,
            '// Clamp: true // UnClamp: false // Blow: true // Move: false'
        );

        const gitDiffHover = hoverProviders[0].provideHover(gitDiffDoc, new Position(1, 12));
        assert.ok(gitDiffHover && gitDiffHover.contents.value.includes('Pending'));

        const gitDiffConfigDecs = appliedDecorations.get(gitDiffConfigDoc.uri.toString()) || [];
        assert.strictEqual(gitDiffConfigDecs.length, 0, 'Config file in Git Diff left pane should be skipped');
        console.log('  ✓ Git Diff Editor (left pane) inline, hover, and config skip verified');

        // 5. Verify HoverProvider (value-based and index-based).
        const hover = hoverProviders[0].provideHover(jsonDoc, new Position(1, 12));
        assert.ok(hover, 'Hover should return a tooltip for status: 1');
        assert.ok(hover.contents.value.includes('OrderStatus'));
        assert.ok(hover.contents.value.includes('Pending'));
        assert.ok(hover.contents.value.includes('Open Definition'));

        const idxHover = hoverProviders[0].provideHover(jsonDoc, new Position(5, 29)); // `true` at index 2 (Blow)
        assert.ok(idxHover, 'Hover should return a tooltip for operation[2]');
        assert.ok(idxHover.contents.value.includes('Operation'));
        assert.ok(idxHover.contents.value.includes('[2]'));
        assert.ok(idxHover.contents.value.includes('Blow'));
        console.log('  ✓ Hover provider verified (value-based + index-based)');

        // 6. Verify CompletionItemProvider on JSON & YAML (and skip on index-based array).
        const jsonItems = completionProviders[0].provideCompletionItems(jsonDoc, new Position(1, 12));
        assert.ok(Array.isArray(jsonItems) && jsonItems.length === 2);
        assert.strictEqual(jsonItems[0].insertText, '1');
        assert.strictEqual(jsonItems[1].insertText, '2');

        const idxItems = completionProviders[0].provideCompletionItems(jsonDoc, new Position(5, 29));
        assert.strictEqual(idxItems, undefined, 'Index-based array should not suggest index keys as values');

        const yamlItems = completionProviders[0].provideCompletionItems(yamlDoc, new Position(0, 8));
        assert.ok(Array.isArray(yamlItems) && yamlItems.length === 2);
        console.log('  ✓ Completion provider verified for JSON and YAML');

        // 7. Verify copyPath & toggleInline commands.
        await registeredCommands.get('jsonReference.copyPath')();
        assert.strictEqual(clipboardText, '$.status');

        await registeredCommands.get('jsonReference.toggleInline')();
        assert.strictEqual(settings['inline.enabled'], false);
        assert.strictEqual((appliedDecorations.get(jsonDoc.uri.toString()) || []).length, 0);
        console.log('  ✓ copyPath and toggleInline commands verified');

        // Clean up disposables.
        for (const d of subscriptions) {
            if (d && typeof d.dispose === 'function') {
                d.dispose();
            }
        }
        ext.deactivate();
    } finally {
        Module._load = origLoad;
        await fs.promises.rm(tmpRoot, { recursive: true, force: true });
    }

    console.log('\nExtension smoke tests passed!');
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
