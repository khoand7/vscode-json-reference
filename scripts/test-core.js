/**
 * Pure-Node unit test suite for `vscode-json-reference` core modules.
 * Tests JSON/JSONC/YAML parsers, path & glob matching, multi-scope enum registry,
 * inline line annotation (including multi-enum lines & minified-line skipping),
 * comment-preserving config editing, and incremental SourceCache.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
    parseStructuredDocument,
    getCursorContext,
    buildCandidatePaths,
    formatExactPath,
    formatWildcardPath,
} = require('../out/parsers');
const { compilePathPattern, matchPath, compileGlob } = require('../out/pathMatcher');
const { EnumRegistry } = require('../out/enumRegistry');
const { buildLineAnnotation, MAX_ANNOTATED_LINE_LENGTH } = require('../out/annotate');
const { upsertBindingInConfig, parseIndexLabelsInput } = require('../out/configEditor');
const { SourceCache } = require('../out/sourceCache');

let passed = 0;
async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`  ✓ ${name}`);
    } catch (err) {
        console.error(`  ✗ ${name}`);
        console.error(err);
        process.exitCode = 1;
    }
}

async function run() {
    console.log('Running core unit tests...');

    // --- 1. JSON / JSONC Parser ---
    await test('parseStructuredDocument extracts scalar nodes and paths from JSONC', () => {
        const text = `{
  // Order sample
  "status": 1,
  "orders": [
    { "status": 2, "role": "ADM" }
  ],
  "permissions": [1, 2],
}`;
        const doc = parseStructuredDocument(text, 'jsonc');
        assert.strictEqual(doc.isMinifiedDocument, false);
        assert.strictEqual(doc.nodes.length, 5);

        assert.deepStrictEqual(doc.nodes[0].path, ['status']);
        assert.strictEqual(doc.nodes[0].valueKey, '1');
        assert.strictEqual(doc.nodes[0].line, 2);

        assert.deepStrictEqual(doc.nodes[1].path, ['orders', 0, 'status']);
        assert.strictEqual(doc.nodes[1].valueKey, '2');
        assert.deepStrictEqual(doc.nodes[2].path, ['orders', 0, 'role']);
        assert.strictEqual(doc.nodes[2].valueKey, 'ADM');
        assert.strictEqual(doc.nodes[2].line, doc.nodes[1].line);

        assert.deepStrictEqual(doc.nodes[3].path, ['permissions', 0]);
        assert.deepStrictEqual(doc.nodes[4].path, ['permissions', 1]);
    });

    await test('getCursorContext resolves incomplete JSON value for autocomplete', () => {
        const text = `{\n  "status": \n}`;
        const offset = text.indexOf('"status": ') + '"status": '.length;
        const ctx = getCursorContext(text, offset, 'json');
        assert.ok(ctx);
        assert.deepStrictEqual(ctx.path, ['status']);
        assert.strictEqual(ctx.inValuePosition, true);
        assert.strictEqual(ctx.inString, false);
    });

    await test('getCursorContext resolves cursor inside quoted JSON string', () => {
        const text = `{\n  "role": "AD"\n}`;
        const offset = text.indexOf('"AD"') + 3; // between D and closing quote
        const ctx = getCursorContext(text, offset, 'json');
        assert.ok(ctx);
        assert.deepStrictEqual(ctx.path, ['role']);
        assert.strictEqual(ctx.inValuePosition, true);
        assert.strictEqual(ctx.inString, true);
    });

    // --- 2. YAML Parser ---
    await test('parseStructuredDocument extracts scalar nodes and paths from YAML', () => {
        const text = `status: 1
orders:
  - status: 2
    role: ADM
permissions: [1, 2]
`;
        const doc = parseStructuredDocument(text, 'yaml');
        assert.strictEqual(doc.isMinifiedDocument, false);
        assert.strictEqual(doc.nodes.length, 5);

        assert.deepStrictEqual(doc.nodes[0].path, ['status']);
        assert.strictEqual(doc.nodes[0].valueKey, '1');
        assert.strictEqual(doc.nodes[0].line, 0);

        assert.deepStrictEqual(doc.nodes[1].path, ['orders', 0, 'status']);
        assert.strictEqual(doc.nodes[1].valueKey, '2');

        assert.deepStrictEqual(doc.nodes[2].path, ['orders', 0, 'role']);
        assert.strictEqual(doc.nodes[2].valueKey, 'ADM');

        assert.deepStrictEqual(doc.nodes[3].path, ['permissions', 0]);
        assert.deepStrictEqual(doc.nodes[4].path, ['permissions', 1]);
        assert.strictEqual(doc.nodes[3].line, doc.nodes[4].line);
    });

    await test('getCursorContext resolves empty YAML value after colon', () => {
        const text = `status: \nrole: ADM\n`;
        const offset = 'status: '.length;
        const ctx = getCursorContext(text, offset, 'yaml');
        assert.ok(ctx);
        assert.deepStrictEqual(ctx.path, ['status']);
        assert.strictEqual(ctx.inValuePosition, true);
    });

    // --- 3. Path & Glob Matcher ---
    await test('compilePathPattern & matchPath support exact, wildcard, and recursive patterns', () => {
        const exact = compilePathPattern('$.orders[0].status');
        const arrWild = compilePathPattern('$.orders[*].status');
        const keyWild = compilePathPattern('$.regions.*.status');
        const recursive = compilePathPattern('$..status');
        const bare = compilePathPattern('status');

        assert.ok(exact && arrWild && keyWild && recursive && bare);
        assert.strictEqual(matchPath(exact, ['orders', 0, 'status']), true);
        assert.strictEqual(matchPath(exact, ['orders', 1, 'status']), false);

        assert.strictEqual(matchPath(arrWild, ['orders', 5, 'status']), true);
        assert.strictEqual(matchPath(keyWild, ['regions', 'vn', 'status']), true);
        assert.strictEqual(matchPath(keyWild, ['regions', 0, 'status']), false);

        assert.strictEqual(matchPath(recursive, ['status']), true);
        assert.strictEqual(matchPath(recursive, ['a', 'b', 2, 'status']), true);
        assert.strictEqual(matchPath(bare, ['status']), true);

        // Specificity ordering: exact > wildcard > recursive
        assert.ok(exact.specificity > arrWild.specificity);
        assert.ok(arrWild.specificity > recursive.specificity);
    });

    await test('compileGlob supports **, *, ?, and brace alternatives', () => {
        const g1 = compileGlob('data/orders/**/*.{json,yaml,yml}');
        assert.strictEqual(g1.regex.test('data/orders/sample.json'), true);
        assert.strictEqual(g1.regex.test('data/orders/2026/a.yaml'), true);
        assert.strictEqual(g1.regex.test('data/users/sample.json'), false);

        const g2 = compileGlob('*.json');
        assert.strictEqual(g2.regex.test('config.json'), true);
        assert.strictEqual(g2.regex.test('sub/config.json'), false);
    });

    await test('buildCandidatePaths returns wildcard, exact, and recursive suggestions', () => {
        const candidates = buildCandidatePaths(['orders', 2, 'status']);
        assert.strictEqual(formatExactPath(['orders', 2, 'status']), '$.orders[2].status');
        assert.strictEqual(formatWildcardPath(['orders', 2, 'status']), '$.orders[*].status');
        assert.deepStrictEqual(
            candidates.map(c => c.pattern),
            ['$.orders[*].status', '$.orders[2].status', '$..status']
        );

        // Top-level array containing an array property preserves trailing [*] on recursive path
        const arrCandidates = buildCandidatePaths([0, 'responsibilty', 1]);
        assert.deepStrictEqual(
            arrCandidates.map(c => c.pattern),
            ['$[*].responsibilty[*]', '$[0].responsibilty[1]', '$..responsibilty[*]']
        );

        // Cursor placed on the array property key ("responsibilty") resolves to its array elements
        const { resolveBindablePath } = require('../out/parsers');
        const sample = `[{"responsibilty": [true, false, true], "role": 1}]`;
        const parsed = parseStructuredDocument(sample, 'json');
        const keyCtx = getCursorContext(sample, sample.indexOf('responsibilty') + 2, 'json', parsed);
        assert.ok(keyCtx);
        const resolvedArr = resolveBindablePath(parsed, keyCtx.path, keyCtx.node);
        assert.strictEqual(resolvedArr.isArrayElement, true);
        assert.deepStrictEqual(resolvedArr.path, [0, 'responsibilty', 0]);
        assert.strictEqual(resolvedArr.node.value, true);

        // Cursor placed on a scalar property key ("role") stays non-array
        const roleCtx = getCursorContext(sample, sample.indexOf('role') + 1, 'json', parsed);
        const resolvedRole = resolveBindablePath(parsed, roleCtx.path, roleCtx.node);
        assert.strictEqual(resolvedRole.isArrayElement, false);
    });

    // --- 4. EnumRegistry & Scope Precedence ---
    await test('EnumRegistry enforces .vscode/json-reference.json > .jsonreference > global', () => {
        const globalCfg = `{
            "enums": {
                "OrderStatus": { "1": "Global Pending", "2": "Global Paid", "9": "Global Archived" }
            },
            "mappings": [
                { "fileMatch": ["**/*.json"], "paths": { "$..status": "OrderStatus" } }
            ]
        }`;
        const rootCfg = `{
            "enums": {
                "OrderStatus": { "1": "Root Pending", "2": "Root Paid" }
            },
            "mappings": [
                { "fileMatch": ["data/**/*.json"], "paths": { "$.orders[*].status": "OrderStatus" } }
            ]
        }`;
        const vscodeCfg = `{
            "enums": {
                "OrderStatus": { "1": "VSCode Pending" }
            }
        }`;

        const reg = new EnumRegistry([
            { filePath: '/home/u/.jsonreference', scope: 'global', priority: 10, text: globalCfg },
            { filePath: '/ws/.jsonreference', scope: 'project-root', priority: 20, text: rootCfg },
            { filePath: '/ws/.vscode/json-reference.json', scope: 'project-vscode', priority: 30, text: vscodeCfg },
        ]);

        // Key "1" overridden by .vscode/json-reference.json
        const m1 = reg.lookupValue('data/orders.json', ['orders', 0, 'status'], '1');
        assert.ok(m1);
        assert.strictEqual(m1.meaning, 'VSCode Pending');
        assert.strictEqual(m1.definitionLocation.scope, 'project-vscode');

        // Key "2" inherited from .jsonreference
        const m2 = reg.lookupValue('data/orders.json', ['orders', 0, 'status'], '2');
        assert.ok(m2);
        assert.strictEqual(m2.meaning, 'Root Paid');
        assert.strictEqual(m2.definitionLocation.scope, 'project-root');

        // Key "9" inherited from global
        const m9 = reg.lookupValue('data/orders.json', ['orders', 0, 'status'], '9');
        assert.ok(m9);
        assert.strictEqual(m9.meaning, 'Global Archived');
        assert.strictEqual(m9.definitionLocation.scope, 'global');
    });

    // --- 5. Inline Line Annotation ---
    await test('buildLineAnnotation formats single-enum, multi-key, and array lines accurately', () => {
        const text1 = `{ "type": 1, "user": 1 }`;
        const doc1 = parseStructuredDocument(text1, 'json');
        const text2 = `{ "user": 2, "type": 2 }`;
        const doc2 = parseStructuredDocument(text2, 'json');
        const textArr = `{ "permissions": [1, 2] }`;
        const docArr = parseStructuredDocument(textArr, 'json');

        const lookupByPath = node => {
            const key = node.path[node.path.length - 1];
            if (key === 'type') {
                return node.valueKey === '1'
                    ? { enumName: 'OrderType', valueKey: '1', meaning: 'Order' }
                    : { enumName: 'OrderType', valueKey: '2', meaning: 'Refund' };
            }
            if (key === 'user') {
                return node.valueKey === '1'
                    ? { enumName: 'UserRole', valueKey: '1', meaning: 'Admin' }
                    : { enumName: 'UserRole', valueKey: '2', meaning: 'Guest' };
            }
            if (node.path[0] === 'permissions') {
                return node.valueKey === '1'
                    ? { enumName: 'Permission', valueKey: '1', meaning: 'Read' }
                    : { enumName: 'Permission', valueKey: '2', meaning: 'Write' };
            }
            return undefined;
        };

        // Single enum on a line -> `// Order`
        const single = buildLineAnnotation('  "type": 1,', [doc1.nodes[0]], lookupByPath, { maxLength: 50 });
        assert.strictEqual(single, '// Order');

        // Multiple enums with distinct keys -> `// type: Order // user: Admin`
        const multi1 = buildLineAnnotation(text1, doc1.nodesByLine.get(0), lookupByPath, { maxLength: 50 });
        assert.strictEqual(multi1, '// type: Order // user: Admin');

        // Reversed key order -> `// user: Guest // type: Refund`
        const multi2 = buildLineAnnotation(text2, doc2.nodesByLine.get(0), lookupByPath, { maxLength: 50 });
        assert.strictEqual(multi2, '// user: Guest // type: Refund');

        // Array of enums on one line -> stays clean without numeric indices: `// Read // Write`
        const arrLine = buildLineAnnotation(textArr, docArr.nodesByLine.get(0), lookupByPath, { maxLength: 50 });
        assert.strictEqual(arrLine, '// Read // Write');
    });

    await test('EnumRegistry + buildLineAnnotation support index-based arrays (by: "index")', () => {
        const cfgText = `{
            "enums": {
                "Operation": { "0": "Clamp", "1": "UnClamp", "2": "Blow", "3": "Move" }
            },
            "mappings": [
                {
                    "fileMatch": ["**/*.{json,yaml}"],
                    "paths": {
                        "$.operation[*]": { "enum": "Operation", "by": "index" }
                    }
                }
            ]
        }`;
        const reg = new EnumRegistry([
            { filePath: '/ws/.jsonreference', scope: 'project-root', priority: 20, text: cfgText },
        ]);

        const jsonLine = `  "operation": [true, false, true, false]`;
        const jsonDoc = parseStructuredDocument(`{\n${jsonLine}\n}`, 'json');
        const jsonOut = buildLineAnnotation(
            jsonLine,
            jsonDoc.nodesByLine.get(1),
            n => {
                const hit = reg.lookupValue('machine.json', n.path, n.valueKey);
                return hit
                    ? {
                          enumName: hit.enumName,
                          valueKey: hit.valueKey,
                          meaning: hit.meaning,
                          lookupBy: hit.lookupBy,
                          lookupKey: hit.lookupKey,
                      }
                    : undefined;
            },
            { maxLength: 50 }
        );
        assert.strictEqual(jsonOut, '// Clamp: true // UnClamp: false // Blow: true // Move: false');

        // Verify YAML index-based array produces the exact same inline annotation.
        const yamlLine = `operation: [true, false, true, false]`;
        const yamlDoc = parseStructuredDocument(yamlLine, 'yaml');
        const yamlOut = buildLineAnnotation(
            yamlLine,
            yamlDoc.nodesByLine.get(0),
            n => {
                const hit = reg.lookupValue('machine.yaml', n.path, n.valueKey);
                return hit
                    ? {
                          enumName: hit.enumName,
                          valueKey: hit.valueKey,
                          meaning: hit.meaning,
                          lookupBy: hit.lookupBy,
                          lookupKey: hit.lookupKey,
                      }
                    : undefined;
            },
            { maxLength: 50 }
        );
        assert.strictEqual(yamlOut, '// Clamp: true // UnClamp: false // Blow: true // Move: false');
    });

    await test('buildLineAnnotation ignores minified lines exceeding MAX_ANNOTATED_LINE_LENGTH', () => {
        const longLine = '{"status":1,' + '"a":1,'.repeat(400) + '"end":1}';
        assert.ok(longLine.length > MAX_ANNOTATED_LINE_LENGTH);
        const doc = parseStructuredDocument(longLine, 'json');
        assert.strictEqual(doc.isMinifiedDocument, true);

        const result = buildLineAnnotation(
            longLine,
            doc.nodesByLine.get(0),
            () => ({ enumName: 'OrderStatus', valueKey: '1', meaning: 'Pending' }),
            { maxLength: 50 }
        );
        assert.strictEqual(result, undefined);
    });

    // --- 6. Config Editor (comment-preserving) ---
    await test('upsertBindingInConfig preserves comments and adds new enum & mapping', () => {
        const initial = `{\n  // Keep this comment\n  "enums": {},\n  "mappings": []\n}\n`;
        const updated = upsertBindingInConfig({
            existingText: initial,
            fileMatch: 'data/*.json',
            pathPattern: '$.orders[*].status',
            enumName: 'OrderStatus',
            newEnumEntries: { '1': 'Pending' },
        });
        assert.ok(updated.includes('// Keep this comment'));
        const reg = new EnumRegistry([
            { filePath: '/ws/.jsonreference', scope: 'project-root', priority: 20, text: updated },
        ]);
        const hit = reg.lookupValue('data/test.json', ['orders', 0, 'status'], '1');
        assert.ok(hit);
        assert.strictEqual(hit.meaning, 'Pending');
    });

    await test('parseIndexLabelsInput & upsertBindingInConfig support index-based array bindings', () => {
        assert.deepStrictEqual(parseIndexLabelsInput('Clamp, UnClamp, Blow, Move'), {
            '0': 'Clamp',
            '1': 'UnClamp',
            '2': 'Blow',
            '3': 'Move',
        });
        // Empty slot preserves subsequent 0-based indices
        assert.deepStrictEqual(parseIndexLabelsInput('Clamp, , Blow'), {
            '0': 'Clamp',
            '2': 'Blow',
        });

        const updated = upsertBindingInConfig({
            existingText: '{\n  "enums": {},\n  "mappings": []\n}\n',
            fileMatch: '**/*.json',
            pathPattern: '$.operation[*]',
            enumName: 'Operation',
            lookupBy: 'index',
            newEnumEntries: parseIndexLabelsInput('Clamp, UnClamp, Blow, Move'),
        });
        const reg = new EnumRegistry([
            { filePath: '/ws/.jsonreference', scope: 'project-root', priority: 20, text: updated },
        ]);
        const hit = reg.lookupValue('machine.json', ['operation', 2], 'true');
        assert.ok(hit);
        assert.strictEqual(hit.lookupBy, 'index');
        assert.strictEqual(hit.meaning, 'Blow');
        assert.strictEqual(hit.valueKey, 'true');

        // Re-binding with the same enum name merges new entries instead of silently dropping them
        const merged = upsertBindingInConfig({
            existingText: updated,
            fileMatch: '**/*.json',
            pathPattern: '$.operation[*]',
            enumName: 'Operation',
            lookupBy: 'index',
            newEnumEntries: { '4': 'Stop' },
        });
        const reg2 = new EnumRegistry([
            { filePath: '/ws/.jsonreference', scope: 'project-root', priority: 20, text: merged },
        ]);
        assert.strictEqual(reg2.lookupValue('machine.json', ['operation', 0], 'true').meaning, 'Clamp');
        assert.strictEqual(reg2.lookupValue('machine.json', ['operation', 4], 'false').meaning, 'Stop');
    });

    // --- 7. SourceCache ---
    await test('SourceCache caches unchanged files and detects updates', async () => {
        const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'json-ref-cache-'));
        const cfgFile = path.join(tmpDir, '.jsonreference');
        try {
            const cache = new SourceCache();
            const missing = await cache.load(cfgFile);
            assert.strictEqual(missing.exists, false);

            await fs.promises.writeFile(cfgFile, '{"enums":{}}', 'utf8');
            const first = await cache.load(cfgFile);
            assert.strictEqual(first.exists, true);
            assert.strictEqual(first.changed, true);
            assert.strictEqual(first.fromCache, false);

            const second = await cache.load(cfgFile);
            assert.strictEqual(second.exists, true);
            assert.strictEqual(second.changed, false);
            assert.strictEqual(second.fromCache, true);

            await fs.promises.writeFile(cfgFile, '{"enums":{"A":{"1":"One"}}}', 'utf8');
            const third = await cache.load(cfgFile, true);
            assert.strictEqual(third.changed, true);
            assert.ok(third.text.includes('"One"'));
        } finally {
            await fs.promises.rm(tmpDir, { recursive: true, force: true });
        }
    });

    console.log(`\nCore unit tests passed: ${passed}`);
}

run();
