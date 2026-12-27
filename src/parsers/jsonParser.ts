/**
 * Fault-tolerant JSON and JSONC parser built on Microsoft's `jsonc-parser`.
 * Extracts scalar value nodes with their exact document paths and source ranges,
 * and resolves cursor context for hover, completion, and path-binding commands.
 *
 * Pure module (no `vscode` import) so it can be unit-tested with plain Node.
 */

import {
    Node as JsonNode,
    ParseError,
    getLocation,
    parseTree,
} from 'jsonc-parser';

import {
    CursorContext,
    LineIndex,
    ParsedDocument,
    PathSegment,
    ScalarNode,
    SupportedLanguage,
    detectMinifiedDocument,
    indexNodesByLine,
} from './types';

function walkJsonNode(
    node: JsonNode,
    path: PathSegment[],
    lineIndex: LineIndex,
    out: ScalarNode[]
): void {
    if (node.type === 'object' && node.children) {
        for (const prop of node.children) {
            if (prop.type !== 'property' || !prop.children || prop.children.length < 2) {
                continue;
            }
            const keyNode = prop.children[0];
            const valNode = prop.children[1];
            if (typeof keyNode.value !== 'string') {
                continue;
            }
            path.push(keyNode.value);
            walkJsonNode(valNode, path, lineIndex, out);
            path.pop();
        }
        return;
    }

    if (node.type === 'array' && node.children) {
        for (let i = 0; i < node.children.length; i++) {
            path.push(i);
            walkJsonNode(node.children[i], path, lineIndex, out);
            path.pop();
        }
        return;
    }

    if (node.type === 'string' || node.type === 'number' || node.type === 'boolean') {
        const val = node.value;
        if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') {
            return;
        }
        const start = lineIndex.positionAt(node.offset);
        const end = lineIndex.positionAt(node.offset + node.length);
        out.push({
            path: [...path],
            valueKey: String(val),
            value: val,
            isString: node.type === 'string',
            offset: node.offset,
            length: node.length,
            line: start.line,
            column: start.column,
            endLine: end.line,
            endColumn: end.column,
        });
    }
}

/**
 * Parses a JSON or JSONC document into normalized scalar nodes.
 * Tolerates trailing commas, comments, and partial syntax errors while typing.
 */
export function parseJsonDocument(
    text: string,
    language: Extract<SupportedLanguage, 'json' | 'jsonc'> = 'json'
): ParsedDocument {
    const lineIndex = new LineIndex(text);
    const errors: ParseError[] = [];
    const root = parseTree(text, errors, {
        allowTrailingComma: true,
        disallowComments: false,
    });

    const nodes: ScalarNode[] = [];
    if (root) {
        walkJsonNode(root, [], lineIndex, nodes);
    }

    return {
        language,
        nodes,
        nodesByLine: indexNodesByLine(nodes),
        lineCount: lineIndex.lineCount,
        isMinifiedDocument: detectMinifiedDocument(text, lineIndex.lineCount),
    };
}

/** Finds the scalar node containing `offset` (inclusive of end offset for cursor adjacency). */
export function findNodeAtOffset(doc: ParsedDocument, offset: number): ScalarNode | undefined {
    let low = 0;
    let high = doc.nodes.length - 1;
    while (low <= high) {
        const mid = (low + high) >> 1;
        const n = doc.nodes[mid];
        if (offset < n.offset) {
            high = mid - 1;
        } else if (offset > n.offset + n.length) {
            low = mid + 1;
        } else {
            return n;
        }
    }
    return undefined;
}

/**
 * Resolves the cursor path and value-editing context at `offset` in a JSON/JSONC document.
 * Works even when the user is in the middle of typing an incomplete value (e.g. `"status": `).
 */
export function getJsonCursorContext(text: string, offset: number, parsed?: ParsedDocument): CursorContext | undefined {
    const doc = parsed ?? parseJsonDocument(text);
    const node = findNodeAtOffset(doc, offset);

    if (node) {
        const insideQuotes =
            node.isString && offset > node.offset && offset < node.offset + node.length;
        return {
            path: node.path,
            inValuePosition: true,
            inString: insideQuotes,
            replaceOffset: node.offset,
            replaceLength: node.length,
            node,
        };
    }

    // Fallback to jsonc-parser's streaming location tracker for incomplete syntax
    // such as `"status": |` or `"permissions": [1, |]` or `"status": "|`.
    const location = getLocation(text, offset);
    if (location.path.length === 0) {
        return undefined;
    }

    // When cursor is on a property key (e.g. `"stat|us": 1`), it is not a value position,
    // though Bind Path / Copy Path can still use the property path.
    const inValuePosition = !location.isAtPropertyKey;

    // Detect if the user opened a quote right before the cursor (e.g. `"status": "A|`).
    let inString = false;
    let replaceOffset = offset;
    let replaceLength = 0;

    if (inValuePosition) {
        // Scan backward on the current line to find any unclosed string or partial token.
        let i = offset - 1;
        while (i >= 0 && text[i] !== '\n' && text[i] !== ':' && text[i] !== ',' && text[i] !== '[' && text[i] !== '{') {
            i--;
        }
        const sliceStart = i + 1;
        const before = text.slice(sliceStart, offset).trimStart();
        const leadingSpaces = text.slice(sliceStart, offset).length - before.length;
        const tokenStart = sliceStart + leadingSpaces;

        if (before.startsWith('"')) {
            inString = true;
            // Check if there is a closing quote right after cursor on the same line.
            let end = offset;
            while (end < text.length && text[end] !== '\n' && text[end] !== '"') {
                end++;
            }
            if (end < text.length && text[end] === '"') {
                end++; // include closing quote in replacement range
            }
            replaceOffset = tokenStart;
            replaceLength = end - tokenStart;
        } else if (before.length > 0) {
            // Partial unquoted token like `"status": 1|` or `"status": tr|`
            let end = offset;
            while (end < text.length && /[A-Za-z0-9_.+-]/.test(text[end])) {
                end++;
            }
            replaceOffset = tokenStart;
            replaceLength = end - tokenStart;
        }
    }

    return {
        path: location.path as PathSegment[],
        inValuePosition,
        inString,
        replaceOffset,
        replaceLength,
    };
}
