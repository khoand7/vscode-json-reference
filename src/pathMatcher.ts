/**
 * JSON/YAML path pattern compiler and file glob matcher.
 * Pure module (no `vscode` import) so it can be unit-tested with plain Node.
 *
 * Supported path patterns:
 *   - `$.status` or `status`       — exact property path from root
 *   - `$.orders[*].status`         — any array index wildcard
 *   - `$.orders[0].status`         — exact array index
 *   - `$.regions.*.status`         — any single-level object key wildcard
 *   - `$..status`                  — recursive descendant match at any depth
 *   - `$["my.key"].status`         — quoted key containing special characters
 */

import { PathSegment } from './parsers/types';

export type PathToken =
    | { kind: 'key'; value: string }
    | { kind: 'index'; value: number }
    | { kind: 'anyIndex' }
    | { kind: 'anyKey' }
    | { kind: 'recursive' };

export interface CompiledPathPattern {
    raw: string;
    tokens: PathToken[];
    /**
     * Higher score = more specific pattern.
     * Exact matches outrank wildcards, which outrank recursive `..` patterns.
     */
    specificity: number;
}

/**
 * Parses a user-authored path pattern into tokens.
 * Returns `undefined` if the pattern is empty or malformed.
 */
export function compilePathPattern(rawPattern: string): CompiledPathPattern | undefined {
    const trimmed = rawPattern.trim();
    if (!trimmed) {
        return undefined;
    }

    let i = 0;
    if (trimmed[0] === '$') {
        i = 1;
    }

    const tokens: PathToken[] = [];
    let specificity = 0;

    while (i < trimmed.length) {
        const ch = trimmed[i];

        if (ch === '.') {
            if (trimmed[i + 1] === '.') {
                tokens.push({ kind: 'recursive' });
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }

        if (ch === '[') {
            const closeIdx = findClosingBracket(trimmed, i);
            if (closeIdx === -1) {
                return undefined;
            }
            const inner = trimmed.slice(i + 1, closeIdx).trim();
            if (inner === '*') {
                tokens.push({ kind: 'anyIndex' });
                specificity += 2;
            } else if (/^\d+$/.test(inner)) {
                tokens.push({ kind: 'index', value: Number(inner) });
                specificity += 4;
            } else if (
                (inner.startsWith('"') && inner.endsWith('"')) ||
                (inner.startsWith("'") && inner.endsWith("'"))
            ) {
                const unquoted = unescapeQuoted(inner.slice(1, -1));
                tokens.push({ kind: 'key', value: unquoted });
                specificity += 4;
            } else {
                return undefined;
            }
            i = closeIdx + 1;
            continue;
        }

        if (ch === '*') {
            tokens.push({ kind: 'anyKey' });
            specificity += 2;
            i += 1;
            continue;
        }

        // Read bare identifier until next `.` or `[`.
        const start = i;
        while (i < trimmed.length && trimmed[i] !== '.' && trimmed[i] !== '[') {
            i++;
        }
        const ident = trimmed.slice(start, i);
        if (!ident) {
            return undefined;
        }
        tokens.push({ kind: 'key', value: ident });
        specificity += 4;
    }

    if (tokens.length === 0) {
        return undefined;
    }

    // Penalize recursive patterns so anchored paths always take precedence.
    const hasRecursive = tokens.some(t => t.kind === 'recursive');
    if (hasRecursive) {
        specificity -= 100;
    }

    return { raw: trimmed, tokens, specificity };
}

function findClosingBracket(str: string, openIdx: number): number {
    let quote: string | undefined;
    for (let i = openIdx + 1; i < str.length; i++) {
        const c = str[i];
        if (quote) {
            if (c === '\\') {
                i++;
                continue;
            }
            if (c === quote) {
                quote = undefined;
            }
        } else if (c === '"' || c === "'") {
            quote = c;
        } else if (c === ']') {
            return i;
        }
    }
    return -1;
}

function unescapeQuoted(s: string): string {
    return s.replace(/\\(.)/g, '$1');
}

function matchTokens(
    tokens: PathToken[],
    ti: number,
    path: PathSegment[],
    pi: number
): boolean {
    if (ti === tokens.length && pi === path.length) {
        return true;
    }
    if (ti === tokens.length) {
        return false;
    }

    const tok = tokens[ti];

    if (tok.kind === 'recursive') {
        // Recursive `..` consumes 0 or more segments of any kind.
        for (let nextPi = pi; nextPi <= path.length; nextPi++) {
            if (matchTokens(tokens, ti + 1, path, nextPi)) {
                return true;
            }
        }
        return false;
    }

    if (pi === path.length) {
        return false;
    }

    const seg = path[pi];
    switch (tok.kind) {
        case 'key':
            return typeof seg === 'string' && seg === tok.value && matchTokens(tokens, ti + 1, path, pi + 1);
        case 'index':
            return typeof seg === 'number' && seg === tok.value && matchTokens(tokens, ti + 1, path, pi + 1);
        case 'anyIndex':
            return typeof seg === 'number' && matchTokens(tokens, ti + 1, path, pi + 1);
        case 'anyKey':
            return typeof seg === 'string' && matchTokens(tokens, ti + 1, path, pi + 1);
    }
}

/** Returns true if `path` matches the compiled path pattern. */
export function matchPath(compiled: CompiledPathPattern, path: PathSegment[]): boolean {
    return matchTokens(compiled.tokens, 0, path, 0);
}

/**
 * Compiles a simple workspace-relative glob pattern into a RegExp.
 * Supports `*`, `**`, `?`, and brace alternatives `{json,yaml,yml}`.
 */
export function compileGlob(pattern: string): { regex: RegExp; specificity: number } {
    const normalized = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    let out = '^';
    let i = 0;

    while (i < normalized.length) {
        const ch = normalized[i];

        if (ch === '*') {
            if (normalized[i + 1] === '*') {
                if (normalized[i + 2] === '/') {
                    // `**/` matches zero or more directory segments.
                    out += '(?:.*/)?';
                    i += 3;
                } else {
                    out += '.*';
                    i += 2;
                }
            } else {
                out += '[^/]*';
                i += 1;
            }
            continue;
        }

        if (ch === '?') {
            out += '[^/]';
            i += 1;
            continue;
        }

        if (ch === '{') {
            const close = normalized.indexOf('}', i + 1);
            if (close !== -1) {
                const alts = normalized
                    .slice(i + 1, close)
                    .split(',')
                    .map(s => escapeRegex(s.trim()))
                    .filter(Boolean);
                if (alts.length > 0) {
                    out += `(?:${alts.join('|')})`;
                    i = close + 1;
                    continue;
                }
            }
        }

        out += escapeRegex(ch);
        i += 1;
    }

    out += '$';

    // Specificity heuristic: literal characters count positively, wildcards subtract.
    let specificity = 0;
    for (const c of normalized) {
        if (c === '*') {
            specificity -= 2;
        } else if (c !== '?') {
            specificity += 1;
        }
    }

    return {
        regex: new RegExp(out, process.platform === 'win32' ? 'i' : ''),
        specificity,
    };
}

function escapeRegex(s: string): string {
    return s.replace(/[.+^$|()[\]\\{}]/g, '\\$&');
}

/** Normalizes a file path to forward slashes for consistent glob matching. */
export function normalizeRelativePath(relPath: string): string {
    return relPath.replace(/\\/g, '/').replace(/^\.\//, '');
}
