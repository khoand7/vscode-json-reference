/**
 * Builds the faded end-of-line inline annotation string for a line of JSON/JSONC/YAML.
 * Pure module (no `vscode` import) so it can be unit-tested with plain Node.
 */

import { ScalarNode } from './parsers/types';

/** Lines longer than this (minified JSON/YAML blobs) are always ignored. */
export const MAX_ANNOTATED_LINE_LENGTH = 2000;

export interface LineAnnotationOptions {
    /** Format template per item. Placeholders: `{meaning}`, `{value}`, `{enum}`. Default: `// {meaning}`. */
    itemFormat?: string;
    /** Separator between multiple annotations on the same line. Default: `" "`. */
    separator?: string;
    /** Maximum character length of each meaning before truncation. Default: `50`. */
    maxLength: number;
    /** Maximum number of annotations displayed per line. Default: `4`. */
    maxPerLine?: number;
    /** Skip duplicate `(enumName, valueKey)` pairs on the same line. Default: `true`. */
    deduplicateOnLine?: boolean;
}

export interface EnumLookupHit {
    enumName: string;
    valueKey: string;
    meaning: string;
}

function collapseWhitespace(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function truncate(text: string, max: number): string {
    return text.length > max ? text.slice(0, Math.max(1, max - 1)) + '…' : text;
}

/**
 * Heuristic check for minified lines:
 *   - Exceeds `MAX_ANNOTATED_LINE_LENGTH` (default 2000 chars), OR
 *   - Single-line document with high token density (e.g. a compact minified JSON object).
 */
export function isMinifiedLine(lineText: string, maxLineLength = MAX_ANNOTATED_LINE_LENGTH): boolean {
    if (lineText.length > maxLineLength) {
        return true;
    }
    return false;
}

/**
 * Builds the end-of-line inline annotation text for a single line.
 *
 * Examples with default `itemFormat = "// {meaning}"` and `separator = " "`:
 *   - 1 enum on line  -> `// Pending`
 *   - 2 enums on line -> `// Pending // Administrator`
 *   - > maxPerLine    -> `// Pending // Paid (+2 more)`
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
    const separator = opts.separator ?? ' ';
    const maxPerLine = opts.maxPerLine ?? 4;
    const deduplicate = opts.deduplicateOnLine ?? true;

    const seen = new Set<string>();
    const parts: string[] = [];
    let hidden = 0;

    for (const node of lineNodes) {
        const hit = lookup(node);
        if (!hit) {
            continue;
        }
        const dedupeKey = `${hit.enumName}\0${hit.valueKey}`;
        if (deduplicate && seen.has(dedupeKey)) {
            continue;
        }
        seen.add(dedupeKey);

        const cleanMeaning = collapseWhitespace(hit.meaning);
        if (!cleanMeaning) {
            continue;
        }

        if (parts.length >= maxPerLine) {
            hidden++;
            continue;
        }

        const truncatedMeaning = truncate(cleanMeaning, opts.maxLength);
        const formatted = itemFormat
            .replace(/\{meaning\}/g, truncatedMeaning)
            .replace(/\{value\}/g, hit.valueKey)
            .replace(/\{enum\}/g, hit.enumName);

        parts.push(formatted);
    }

    if (parts.length === 0) {
        return undefined;
    }

    return parts.join(separator) + (hidden > 0 ? ` (+${hidden} more)` : '');
}
