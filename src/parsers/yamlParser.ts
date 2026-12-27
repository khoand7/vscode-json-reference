/**
 * Fault-tolerant YAML parser built on the zero-dependency `yaml` (v2) package.
 * Extracts scalar value nodes with their exact document paths and source ranges,
 * and resolves cursor context for hover, completion, and path-binding commands.
 *
 * Pure module (no `vscode` import) so it can be unit-tested with plain Node.
 */

import { isMap, isPair, isScalar, isSeq, parseDocument } from 'yaml';

import {
    CursorContext,
    LineIndex,
    ParsedDocument,
    PathSegment,
    ScalarNode,
    detectMinifiedDocument,
    indexNodesByLine,
} from './types';
import { findNodeAtOffset } from './jsonParser';

function walkYamlNode(
    node: unknown,
    path: PathSegment[],
    lineIndex: LineIndex,
    out: ScalarNode[]
): void {
    if (!node || typeof node !== 'object') {
        return;
    }

    if (isMap(node)) {
        for (const item of node.items) {
            if (!isPair(item) || !isScalar(item.key)) {
                continue;
            }
            const keyVal = item.key.value;
            if (keyVal === null || keyVal === undefined) {
                continue;
            }
            path.push(String(keyVal));
            walkYamlNode(item.value, path, lineIndex, out);
            path.pop();
        }
        return;
    }

    if (isSeq(node)) {
        for (let i = 0; i < node.items.length; i++) {
            path.push(i);
            walkYamlNode(node.items[i], path, lineIndex, out);
            path.pop();
        }
        return;
    }

    if (isScalar(node)) {
        const val = node.value;
        if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') {
            return;
        }
        const range = node.range;
        if (!range) {
            return;
        }
        const offset = range[0];
        // range[1] is the end of the scalar token (before trailing whitespace/comments).
        const endOffset = range[1];
        const length = Math.max(0, endOffset - offset);
        const start = lineIndex.positionAt(offset);
        const end = lineIndex.positionAt(endOffset);
        out.push({
            path: [...path],
            valueKey: String(val),
            value: val,
            isString: typeof val === 'string',
            offset,
            length,
            line: start.line,
            column: start.column,
            endLine: end.line,
            endColumn: end.column,
        });
    }
}

/**
 * Parses a YAML document into normalized scalar nodes.
 * Tolerates partial syntax errors while the user is editing.
 */
export function parseYamlDocument(text: string): ParsedDocument {
    const lineIndex = new LineIndex(text);
    const nodes: ScalarNode[] = [];

    try {
        const doc = parseDocument(text, {
            strict: false,
            uniqueKeys: false,
            keepSourceTokens: false,
        });
        if (doc.contents) {
            walkYamlNode(doc.contents, [], lineIndex, nodes);
        }
    } catch {
        // Fall back to empty node list on unrecoverable parse error.
    }

    return {
        language: 'yaml',
        nodes,
        nodesByLine: indexNodesByLine(nodes),
        lineCount: lineIndex.lineCount,
        isMinifiedDocument: detectMinifiedDocument(text, lineIndex.lineCount),
    };
}

/**
 * Walks the YAML AST to find the path of a mapping key or empty value whose range
 * encloses `offset` (e.g. `status: |` where value is currently null/empty).
 */
function findEmptyYamlValuePath(
    node: unknown,
    offset: number,
    path: PathSegment[]
): { path: PathSegment[]; inValuePosition: boolean } | undefined {
    if (!node || typeof node !== 'object') {
        return undefined;
    }

    if (isMap(node)) {
        for (const item of node.items) {
            if (!isPair(item) || !isScalar(item.key) || !item.key.range) {
                continue;
            }
            const keyStr = String(item.key.value ?? '');
            const keyStart = item.key.range[0];
            const keyEnd = item.key.range[1];
            const valNode = item.value as { range?: [number, number, number] } | null | undefined;
            const valRange = valNode?.range;

            // Cursor is directly on the key itself.
            if (offset >= keyStart && offset <= keyEnd) {
                return { path: [...path, keyStr], inValuePosition: false };
            }

            // Cursor is inside the value subtree.
            if (valRange && offset >= valRange[0] && offset <= valRange[2]) {
                path.push(keyStr);
                const nested = findEmptyYamlValuePath(valNode, offset, path);
                if (nested) {
                    return nested;
                }
                path.pop();
                return { path: [...path, keyStr], inValuePosition: true };
            }

            // Empty value right after `key: ` on the same line.
            if (!valNode || (isScalar(valNode) && valNode.value === null)) {
                const pairEnd = valRange ? valRange[2] : item.key.range[2];
                if (offset >= keyEnd && offset <= pairEnd) {
                    return { path: [...path, keyStr], inValuePosition: true };
                }
            }
        }
        return undefined;
    }

    if (isSeq(node)) {
        for (let i = 0; i < node.items.length; i++) {
            const elem = node.items[i] as { range?: [number, number, number] } | null | undefined;
            const r = elem?.range;
            if (r && offset >= r[0] && offset <= r[2]) {
                path.push(i);
                const nested = findEmptyYamlValuePath(elem, offset, path);
                if (nested) {
                    return nested;
                }
                path.pop();
                return { path: [...path, i], inValuePosition: true };
            }
        }
        return undefined;
    }

    return undefined;
}

/**
 * Resolves the cursor path and value-editing context at `offset` in a YAML document.
 */
export function getYamlCursorContext(text: string, offset: number, parsed?: ParsedDocument): CursorContext | undefined {
    const doc = parsed ?? parseYamlDocument(text);
    const node = findNodeAtOffset(doc, offset);

    if (node) {
        const raw = text.slice(node.offset, node.offset + node.length);
        const isQuoted =
            (raw.startsWith('"') && raw.endsWith('"')) ||
            (raw.startsWith("'") && raw.endsWith("'"));
        const inString = isQuoted && offset > node.offset && offset < node.offset + node.length;
        return {
            path: node.path,
            inValuePosition: true,
            inString,
            replaceOffset: node.offset,
            replaceLength: node.length,
            node,
        };
    }

    try {
        const yamlDoc = parseDocument(text, { strict: false, uniqueKeys: false });
        if (yamlDoc.contents) {
            const found = findEmptyYamlValuePath(yamlDoc.contents, offset, []);
            if (found) {
                return {
                    path: found.path,
                    inValuePosition: found.inValuePosition,
                    inString: false,
                    replaceOffset: offset,
                    replaceLength: 0,
                };
            }
        }
    } catch {
        // ignore
    }

    return undefined;
}
