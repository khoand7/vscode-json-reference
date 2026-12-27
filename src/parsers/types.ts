/**
 * Shared AST, path, and line-index types for JSON, JSONC, and YAML parsers.
 * Pure module (no `vscode` import) so it can be unit-tested with plain Node.
 */

export type SupportedLanguage = 'json' | 'jsonc' | 'yaml';

/** A single step in a document path: object property name or array index. */
export type PathSegment = string | number;

/** A parsed scalar value (string, number, or boolean) with its path and source range. */
export interface ScalarNode {
    /** Path from document root, e.g. `['orders', 0, 'status']`. */
    path: PathSegment[];
    /** Normalized string key used for enum dictionary lookup (e.g. `"1"`, `"ADM"`, `"true"`). */
    valueKey: string;
    /** Parsed primitive value. */
    value: string | number | boolean;
    /** True when the scalar was written as a string value. */
    isString: boolean;
    /** 0-indexed UTF-16 character offset in the document text. */
    offset: number;
    /** Character length in the document text. */
    length: number;
    /** 0-indexed start line. */
    line: number;
    /** 0-indexed start column. */
    column: number;
    /** 0-indexed end line. */
    endLine: number;
    /** 0-indexed end column. */
    endColumn: number;
}

/** Result of inspecting the document at a specific cursor offset. */
export interface CursorContext {
    /** Document path at the cursor position. */
    path: PathSegment[];
    /** True when the cursor is in a value position (eligible for enum autocomplete). */
    inValuePosition: boolean;
    /** True when the cursor is inside a quoted string literal. */
    inString: boolean;
    /** Start offset of the value token to replace on completion. */
    replaceOffset: number;
    /** Length of the value token to replace on completion. */
    replaceLength: number;
    /** Matched scalar node at the cursor, if any. */
    node?: ScalarNode;
}

/** Parsed representation of a JSON, JSONC, or YAML document. */
export interface ParsedDocument {
    language: SupportedLanguage;
    /** All scalar value nodes in document order. */
    nodes: ScalarNode[];
    /** Scalar nodes indexed by 0-based start line for O(1) viewport decoration lookup. */
    nodesByLine: Map<number, ScalarNode[]>;
    /** Total number of lines in the document. */
    lineCount: number;
    /** True when the entire document appears to be minified (single long line). */
    isMinifiedDocument: boolean;
}

/** Fast O(log N) mapper from character offset to 0-indexed (line, column). */
export class LineIndex {
    private readonly lineStarts: number[];

    constructor(text: string) {
        const starts = [0];
        for (let i = 0; i < text.length; i++) {
            if (text.charCodeAt(i) === 10 /* \n */) {
                starts.push(i + 1);
            }
        }
        this.lineStarts = starts;
    }

    get lineCount(): number {
        return this.lineStarts.length;
    }

    positionAt(offset: number): { line: number; column: number } {
        const clamped = Math.max(0, offset);
        let low = 0;
        let high = this.lineStarts.length - 1;
        while (low < high) {
            const mid = (low + high + 1) >> 1;
            if (this.lineStarts[mid] <= clamped) {
                low = mid;
            } else {
                high = mid - 1;
            }
        }
        return { line: low, column: clamped - this.lineStarts[low] };
    }
}

const SIMPLE_KEY_RE = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;

function formatSegment(seg: PathSegment, wildcardArrays: boolean): string {
    if (typeof seg === 'number') {
        return wildcardArrays ? '[*]' : `[${seg}]`;
    }
    if (SIMPLE_KEY_RE.test(seg)) {
        return `.${seg}`;
    }
    const escaped = seg.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `["${escaped}"]`;
}

/** Formats a path with exact array indices, e.g. `$.orders[2].status`. */
export function formatExactPath(path: PathSegment[]): string {
    if (path.length === 0) {
        return '$';
    }
    return '$' + path.map(s => formatSegment(s, false)).join('');
}

/** Formats a path with array indices replaced by `[*]`, e.g. `$.orders[*].status`. */
export function formatWildcardPath(path: PathSegment[]): string {
    if (path.length === 0) {
        return '$';
    }
    return '$' + path.map(s => formatSegment(s, true)).join('');
}

/**
 * Formats a recursive descendant path using the last string key, e.g. `$..status`.
 * When the path ends in array index segment(s) (e.g. `['orders', 0, 'responsibilty', 2]`),
 * preserves the trailing `[*]` wildcard(s) so `$..responsibilty[*]` matches the elements.
 */
export function formatRecursivePath(path: PathSegment[]): string | undefined {
    for (let i = path.length - 1; i >= 0; i--) {
        const seg = path[i];
        if (typeof seg === 'string') {
            const keyPart = SIMPLE_KEY_RE.test(seg)
                ? `$..${seg}`
                : `$..["${seg.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
            const trailingArrays = path
                .slice(i + 1)
                .map(() => '[*]')
                .join('');
            return keyPart + trailingArrays;
        }
    }
    return undefined;
}

export interface PathCandidate {
    pattern: string;
    description: string;
}

/**
 * Builds deduplicated candidate path patterns for the "Bind Current Path to Enum…" QuickPick,
 * ordered from most generally useful to most specific.
 */
export function buildCandidatePaths(path: PathSegment[]): PathCandidate[] {
    if (path.length === 0) {
        return [];
    }
    const seen = new Set<string>();
    const out: PathCandidate[] = [];
    const push = (pattern: string | undefined, description: string) => {
        if (!pattern || seen.has(pattern)) {
            return;
        }
        seen.add(pattern);
        out.push({ pattern, description });
    };

    const hasArray = path.some(s => typeof s === 'number');
    if (hasArray) {
        push(formatWildcardPath(path), 'Recommended — matches all array items');
    }
    push(formatExactPath(path), hasArray ? 'Exact path (specific array index)' : 'Exact path from root');
    push(formatRecursivePath(path), 'Recursive — matches this property at any depth');

    return out;
}

/**
 * Normalizes a cursor path for the "Bind Current Path to Enum…" command.
 * When the cursor is on an array's property key or bracket (e.g. `"responsibilty"` in
 * `"responsibilty": [true, false, true]`), resolves to its first direct scalar element
 * so array-element path patterns (`[*]`) and the `by: "index"` / `by: "value"` prompt appear.
 */
export function resolveBindablePath(
    parsed: ParsedDocument | undefined,
    path: PathSegment[],
    node?: ScalarNode
): { path: PathSegment[]; node?: ScalarNode; isArrayElement: boolean } {
    if (path.length > 0 && typeof path[path.length - 1] === 'number') {
        return { path, node, isArrayElement: true };
    }
    if (parsed && path.length > 0) {
        const directElem = parsed.nodes.find(
            n =>
                n.path.length === path.length + 1 &&
                typeof n.path[path.length] === 'number' &&
                path.every((seg, i) => n.path[i] === seg)
        );
        if (directElem) {
            return { path: directElem.path, node: directElem, isArrayElement: true };
        }
    }
    return { path, node, isArrayElement: false };
}

/** Builds a line lookup map from an ordered list of scalar nodes. */
export function indexNodesByLine(nodes: ScalarNode[]): Map<number, ScalarNode[]> {
    const map = new Map<number, ScalarNode[]>();
    for (const node of nodes) {
        let bucket = map.get(node.line);
        if (!bucket) {
            bucket = [];
            map.set(node.line, bucket);
        }
        bucket.push(node);
    }
    return map;
}

/**
 * Heuristic to detect a minified single-line document (e.g. a 1-line JSON blob
 * with many tokens or length > 2000).
 */
export function detectMinifiedDocument(text: string, lineCount: number, maxLineLength = 2000): boolean {
    if (lineCount <= 1 && text.length > maxLineLength) {
        return true;
    }
    return false;
}
