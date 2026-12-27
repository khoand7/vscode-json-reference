/**
 * Builds the faded end-of-line inline annotation string for a line of JSON/JSONC/YAML.
 * Pure module (no `vscode` import) so it can be unit-tested with plain Node.
 */

import { ScalarNode } from './parsers/types';

/** Lines longer than this (minified JSON/YAML blobs) are always ignored. */
export const MAX_ANNOTATED_LINE_LENGTH = 2000;

export interface LineAnnotationOptions {
    /**
     * Format template for single-enum lines and value-based array-of-enum lines.
     * Placeholders: `{meaning}`, `{value}`, `{enum}`, `{key}`. Default: `// {meaning}`.
     */
    itemFormat?: string;
    /**
     * Format template used when a single line contains 2 or more enum values
     * belonging to distinct object keys (e.g. `{"type": 1, "user": 1}`).
     * Placeholders: `{key}`, `{meaning}`, `{value}`, `{enum}`. Default: `// {key}: {meaning}`.
     */
    multiItemFormat?: string;
    /**
     * Format template used for index-based array rules (`{ "enum": "...", "by": "index" }`).
     * Placeholders: `{meaning}`, `{value}`, `{index}`, `{enum}`, `{key}`. Default: `// {meaning}: {value}`.
     */
    indexItemFormat?: string;
    /** Separator between multiple annotations on the same line. Default: `" "`. */
    separator?: string;
    /** Maximum character length of each meaning before truncation. Default: `50`. */
    maxLength: number;
    /** Maximum number of annotations displayed per line. Default: `4`. */
    maxPerLine?: number;
    /** Skip duplicate annotations on the same line. Default: `true`. */
    deduplicateOnLine?: boolean;
}

export interface EnumLookupHit {
    enumName: string;
    valueKey: string;
    meaning: string;
    /** Lookup mode: `'value'` (default) or `'index'` for index-based arrays. */
    lookupBy?: 'value' | 'index';
    /** Key used for lookup (array index string when `lookupBy === 'index'`, else `valueKey`). */
    lookupKey?: string;
    /** Immediate object property key for this value, if not an array element. */
    key?: string;
}

function collapseWhitespace(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function truncate(text: string, max: number): string {
    return text.length > max ? text.slice(0, Math.max(1, max - 1)) + '…' : text;
}

/**
 * Heuristic check for minified lines:
 *   - Exceeds `MAX_ANNOTATED_LINE_LENGTH` (default 2000 chars).
 */
export function isMinifiedLine(lineText: string, maxLineLength = MAX_ANNOTATED_LINE_LENGTH): boolean {
    return lineText.length > maxLineLength;
}

/**
 * Builds the end-of-line inline annotation text for a single line.
 *
 * Examples with defaults:
 *   - 1 enum on line              -> `// Pending`
 *   - 2+ enums with distinct keys -> `// type: Order // user: Admin`
 *   - Value-based enum array      -> `// Read // Write`
 *   - Index-based enum array      -> `// Clamp: true // UnClamp: false // Blow: true // Move: false`
 *   - > maxPerLine                -> `// ... (+2 more)`
 *
 * Returns `undefined` when the line is minified or has no matching enum values.
 */
export function buildLineAnnotation(
    lineText: string,
    lineNodes: ScalarNode[] | undefined,
    lookup: (node: ScalarNode) => EnumLookupHit | undefined,
    opts: LineAnnotationOptions
): string | undefined {
    if (!lineNodes || lineNodes.length === 0 || isMinifiedLine(lineText)) {
        return undefined;
    }

    const itemFormat = opts.itemFormat ?? '// {meaning}';
    const multiItemFormat = opts.multiItemFormat ?? '// {key}: {meaning}';
    const indexItemFormat = opts.indexItemFormat ?? '// {meaning}: {value}';
    const separator = opts.separator ?? ' ';
    const maxPerLine = opts.maxPerLine ?? 4;
    const deduplicate = opts.deduplicateOnLine ?? true;

    const seen = new Set<string>();
    const collected: Array<EnumLookupHit & { cleanMeaning: string; indexKey: string }> = [];

    for (const node of lineNodes) {
        const hit = lookup(node);
        if (!hit) {
            continue;
        }
        const lastSeg = node.path.length > 0 ? node.path[node.path.length - 1] : undefined;
        const key = hit.key ?? (typeof lastSeg === 'string' ? lastSeg : undefined);
        const indexKey =
            hit.lookupBy === 'index'
                ? hit.lookupKey ?? (typeof lastSeg === 'number' ? String(lastSeg) : '')
                : '';

        // Include indexKey for index-based arrays so `[true, false, true]` never deduplicates distinct indices.
        const dedupeKey =
            hit.lookupBy === 'index'
                ? `idx\0${hit.enumName}\0${indexKey}`
                : `${key ?? ''}\0${hit.enumName}\0${hit.valueKey}`;
        if (deduplicate && seen.has(dedupeKey)) {
            continue;
        }
        seen.add(dedupeKey);

        const cleanMeaning = collapseWhitespace(hit.meaning);
        if (!cleanMeaning) {
            continue;
        }

        collected.push({ ...hit, key, indexKey, cleanMeaning });
    }

    if (collected.length === 0) {
        return undefined;
    }

    // Use `multiItemFormat` when the line has 2+ matched value-based enums across distinct object keys.
    const distinctKeys = new Set<string>();
    for (const item of collected) {
        if (item.lookupBy !== 'index' && item.key) {
            distinctKeys.add(item.key);
        }
    }
    const useMultiKeyFormat = collected.length >= 2 && distinctKeys.size >= 2;

    const parts: string[] = [];
    let hidden = 0;

    for (const item of collected) {
        if (parts.length >= maxPerLine) {
            hidden++;
            continue;
        }
        const truncatedMeaning = truncate(item.cleanMeaning, opts.maxLength);
        const template =
            item.lookupBy === 'index'
                ? indexItemFormat
                : useMultiKeyFormat && item.key
                  ? multiItemFormat
                  : itemFormat;

        const formatted = template
            .replace(/\{key\}/g, item.key ?? '')
            .replace(/\{index\}/g, item.indexKey)
            .replace(/\{meaning\}/g, truncatedMeaning)
            .replace(/\{value\}/g, item.valueKey)
            .replace(/\{enum\}/g, item.enumName);
        parts.push(formatted);
    }

    return parts.join(separator) + (hidden > 0 ? ` (+${hidden} more)` : '');
}
