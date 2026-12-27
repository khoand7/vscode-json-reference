/**
 * Incremental per-file cache for config files using `fs.stat` (mtimeMs + size)
 * and SHA-256 content hashes so unchanged config files are not re-read or re-parsed.
 *
 * Pure Node module (no `vscode` import) so it can be unit-tested directly.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';

export interface CachedConfigFile {
    mtimeMs: number;
    size: number;
    hash: string;
    text: string;
}

export interface ConfigFileLoadResult {
    exists: boolean;
    text?: string;
    hash?: string;
    changed: boolean;
    fromCache: boolean;
    warning?: string;
}

export function sha256(text: string): string {
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export class SourceCache {
    private readonly cache = new Map<string, CachedConfigFile>();

    async load(resolvedPath: string, force = false): Promise<ConfigFileLoadResult> {
        const cached = this.cache.get(resolvedPath);

        let stat: fs.Stats;
        try {
            stat = await fs.promises.stat(resolvedPath);
        } catch (err) {
            const code = (err as NodeJS.ErrnoException).code;
            this.cache.delete(resolvedPath);
            if (code === 'ENOENT') {
                return { exists: false, changed: cached !== undefined, fromCache: false };
            }
            return {
                exists: false,
                changed: cached !== undefined,
                fromCache: false,
                warning: `Cannot read ${resolvedPath}: ${(err as Error).message}`,
            };
        }

        if (!force && cached && stat.mtimeMs === cached.mtimeMs && stat.size === cached.size) {
            return {
                exists: true,
                text: cached.text,
                hash: cached.hash,
                changed: false,
                fromCache: true,
            };
        }

        let text: string;
        try {
            text = await fs.promises.readFile(resolvedPath, 'utf8');
        } catch (err) {
            this.cache.delete(resolvedPath);
            return {
                exists: false,
                changed: cached !== undefined,
                fromCache: false,
                warning: `Cannot read ${resolvedPath}: ${(err as Error).message}`,
            };
        }

        const hash = sha256(text);
        if (!force && cached && cached.hash === hash) {
            cached.mtimeMs = stat.mtimeMs;
            cached.size = stat.size;
            return {
                exists: true,
                text: cached.text,
                hash,
                changed: false,
                fromCache: true,
            };
        }

        this.cache.set(resolvedPath, { mtimeMs: stat.mtimeMs, size: stat.size, hash, text });
        return {
            exists: true,
            text,
            hash,
            changed: true,
            fromCache: false,
        };
    }

    invalidate(resolvedPath: string): void {
        this.cache.delete(resolvedPath);
    }

    prune(activePaths: Iterable<string>): void {
        const keep = new Set(activePaths);
        for (const key of this.cache.keys()) {
            if (!keep.has(key)) {
                this.cache.delete(key);
            }
        }
    }

    clear(): void {
        this.cache.clear();
    }
}
