/**
 * Reads extension settings and resolves project/global config file paths
 * in strict priority order:
 *   1. Custom `jsonReference.configFile` (if set)
 *   2. Project `.vscode/json-reference.json`
 *   3. Project `.jsonreference`
 *   4. Global `~/.jsonreference` (or `jsonReference.globalConfigFile`)
 */

import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

import { ConfigScope } from './enumRegistry';
import { normalizeRelativePath } from './pathMatcher';

export const VSCODE_CONFIG_REL = '.vscode/json-reference.json';
export const ROOT_CONFIG_REL = '.jsonreference';
export const DEFAULT_GLOBAL_CONFIG = '~/.jsonreference';

const SECTION = 'jsonReference';

function cfg(): vscode.WorkspaceConfiguration {
    return vscode.workspace.getConfiguration(SECTION);
}

export function inlineEnabled(): boolean {
    return cfg().get<boolean>('inline.enabled', true);
}

export function inlineItemFormat(): string {
    const val = cfg().get<string>('inline.itemFormat', '// {meaning}');
    return typeof val === 'string' && val.length > 0 ? val : '// {meaning}';
}

export function inlineMultiItemFormat(): string {
    const val = cfg().get<string>('inline.multiItemFormat', '// {key}: {meaning}');
    return typeof val === 'string' && val.length > 0 ? val : '// {key}: {meaning}';
}

export function inlineIndexItemFormat(): string {
    const val = cfg().get<string>('inline.indexItemFormat', '// {meaning}: {value}');
    return typeof val === 'string' && val.length > 0 ? val : '// {meaning}: {value}';
}

export function inlineSeparator(): string {
    const val = cfg().get<string>('inline.separator', ' ');
    return typeof val === 'string' ? val : ' ';
}

export function inlineDeduplicateOnLine(): boolean {
    return cfg().get<boolean>('inline.deduplicateOnLine', true);
}

export function inlineMaxPerLine(): number {
    const n = cfg().get<number>('inline.maxPerLine', 4);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 4;
}

export function inlineMaxLength(): number {
    const n = cfg().get<number>('inline.maxLength', 50);
    return Number.isFinite(n) && n >= 10 ? Math.floor(n) : 50;
}

export function hoverEnabled(): boolean {
    return cfg().get<boolean>('hover.enabled', true);
}

export function completionEnabled(): boolean {
    return cfg().get<boolean>('completion.enabled', true);
}

export function maxFileSizeBytes(): number {
    const kb = cfg().get<number>('maxFileSizeKb', 5120);
    const clamped = Number.isFinite(kb) && kb >= 64 ? kb : 5120;
    return Math.floor(clamped) * 1024;
}

/** Flips `jsonReference.inline.enabled` in global user settings and returns the new value. */
export async function toggleInline(): Promise<boolean> {
    const next = !inlineEnabled();
    await cfg().update('inline.enabled', next, vscode.ConfigurationTarget.Global);
    return next;
}

/** First workspace folder path, if any. */
export function workspaceRoot(): string | undefined {
    const folders = vscode.workspace.workspaceFolders;
    return folders && folders.length > 0 ? folders[0].uri.fsPath : undefined;
}

/**
 * Resolves a user-provided path into an absolute filesystem path.
 * Supports `~/…`, `${workspaceFolder}/…`, workspace-relative, and absolute paths.
 */
export function resolvePath(rawPath: string, root = workspaceRoot()): string | undefined {
    let p = rawPath.trim();
    if (!p) {
        return undefined;
    }
    if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) {
        p = path.join(os.homedir(), p.slice(1).replace(/^[\\/]+/, ''));
    }
    if (p.includes('${workspaceFolder}')) {
        if (!root) {
            return undefined;
        }
        p = p.replace(/\$\{workspaceFolder\}/g, root);
    }
    if (path.isAbsolute(p)) {
        return path.normalize(p);
    }
    if (root) {
        return path.normalize(path.join(root, p));
    }
    return undefined;
}

export interface ConfigLayerDescriptor {
    filePath: string;
    scope: ConfigScope;
    priority: number;
}

function pathKey(p: string): string {
    const n = path.normalize(p);
    return process.platform === 'linux' ? n : n.toLowerCase();
}

/**
 * Returns all candidate config file layers in descending priority order,
 * deduplicated by normalized path.
 */
export function collectConfigLayers(root = workspaceRoot()): ConfigLayerDescriptor[] {
    const candidates: ConfigLayerDescriptor[] = [];

    // 1. Optional custom project config (priority 40)
    const customRaw = cfg().get<string>('configFile', '').trim();
    if (customRaw) {
        const resolved = resolvePath(customRaw, root);
        if (resolved) {
            candidates.push({ filePath: resolved, scope: 'custom', priority: 40 });
        }
    }

    // 2. Project `.vscode/json-reference.json` (priority 30 — highest default project scope)
    if (root) {
        candidates.push({
            filePath: path.normalize(path.join(root, VSCODE_CONFIG_REL)),
            scope: 'project-vscode',
            priority: 30,
        });
        // 3. Project `.jsonreference` at workspace root (priority 20)
        candidates.push({
            filePath: path.normalize(path.join(root, ROOT_CONFIG_REL)),
            scope: 'project-root',
            priority: 20,
        });
    }

    // 4. Global config file (priority 10)
    const globalRaw = cfg().get<string>('globalConfigFile', DEFAULT_GLOBAL_CONFIG).trim() || DEFAULT_GLOBAL_CONFIG;
    const globalResolved = resolvePath(globalRaw, root);
    if (globalResolved) {
        candidates.push({ filePath: globalResolved, scope: 'global', priority: 10 });
    }

    const seen = new Set<string>();
    return candidates.filter(c => {
        const k = pathKey(c.filePath);
        if (seen.has(k)) {
            return false;
        }
        seen.add(k);
        return true;
    });
}

/** Returns the resolved global config file path. */
export function globalConfigPath(): string | undefined {
    const raw = cfg().get<string>('globalConfigFile', DEFAULT_GLOBAL_CONFIG).trim() || DEFAULT_GLOBAL_CONFIG;
    return resolvePath(raw);
}

/**
 * Extracts a normalized filesystem path from a TextDocument, supporting both
 * `file:` URIs and virtual diff URIs (such as `git:`, `gitfs:`, `pr:`, etc.).
 */
export function extractDocumentFsPath(doc: vscode.TextDocument): string | undefined {
    const raw = doc.uri.fsPath || doc.uri.path;
    if (!raw) {
        return undefined;
    }
    if (doc.uri.scheme === 'git' && raw.endsWith('.git')) {
        return raw.slice(0, -4);
    }
    return raw;
}

/**
 * Converts a document's absolute path into a workspace-relative path with forward slashes
 * for glob matching. Falls back to basename when outside any workspace folder.
 */
export function toRelativeFilePath(fsPath: string): string {
    const folders = vscode.workspace.workspaceFolders;
    if (folders) {
        for (const folder of folders) {
            const rel = path.relative(folder.uri.fsPath, fsPath);
            if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
                return normalizeRelativePath(rel);
            }
        }
    }
    return normalizeRelativePath(path.basename(fsPath));
}

/**
 * Resolves a TextDocument (including left/right panes of VS Code Diff Editors
 * and unsaved `untitled:` buffers) to a workspace-relative path for `fileMatch` glob evaluation.
 */
export function toDocumentRelativePath(doc: vscode.TextDocument): string {
    if (doc.uri.scheme === 'untitled') {
        const base = normalizeRelativePath(doc.fileName || 'untitled');
        const ext = doc.languageId === 'yaml' ? '.yaml' : doc.languageId === 'jsonc' ? '.jsonc' : '.json';
        return base.includes('.') ? base : `${base}${ext}`;
    }
    const fsPath = extractDocumentFsPath(doc);
    if (fsPath) {
        return toRelativeFilePath(fsPath);
    }
    return normalizeRelativePath(doc.fileName);
}
