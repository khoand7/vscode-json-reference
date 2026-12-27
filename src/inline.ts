/**
 * Renders faded end-of-line enum annotations for JSON, JSONC, and YAML documents.
 * Only visible viewport lines (plus a small scroll buffer) are decorated, and
 * updates are debounced while typing or scrolling.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { LineAnnotationOptions, buildLineAnnotation } from './annotate';
import { extractDocumentFsPath, toDocumentRelativePath } from './config';
import { DocumentAstCache } from './documentCache';
import { EnumRegistry } from './enumRegistry';
import { isSupportedLanguage } from './parsers';

/** Extra lines decorated above/below the viewport for seamless scrolling. */
const VIEWPORT_BUFFER = 100;
const TYPE_DEBOUNCE_MS = 250;
const SCROLL_DEBOUNCE_MS = 100;

export interface InlineDecoratorDeps {
    getRegistry(): EnumRegistry;
    astCache: DocumentAstCache;
    isSkippedFile(fsPath: string): boolean;
    enabled(): boolean;
    options(): LineAnnotationOptions;
}

function samePath(a: string, b: string): boolean {
    const na = path.normalize(a);
    const nb = path.normalize(b);
    return process.platform === 'linux' ? na === nb : na.toLowerCase() === nb.toLowerCase();
}

export function makeFileMatcher(paths: () => string[]): (fsPath: string) => boolean {
    return fsPath => paths().some(p => samePath(p, fsPath));
}

export class InlineDecorator implements vscode.Disposable {
    private readonly decorationType: vscode.TextEditorDecorationType;
    private readonly disposables: vscode.Disposable[] = [];
    private readonly timers = new Map<vscode.TextEditor, ReturnType<typeof setTimeout>>();

    constructor(private readonly deps: InlineDecoratorDeps) {
        this.decorationType = vscode.window.createTextEditorDecorationType({
            isWholeLine: true,
            after: {
                color: new vscode.ThemeColor('editorCodeLens.foreground'),
                fontStyle: 'italic',
                margin: '0 0 0 2em',
            },
            rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
        });

        this.disposables.push(
            this.decorationType,
            vscode.window.onDidChangeVisibleTextEditors(() => this.refreshAll()),
            vscode.window.onDidChangeActiveTextEditor(editor => {
                if (editor) {
                    this.update(editor);
                }
            }),
            vscode.window.onDidChangeTextEditorVisibleRanges(e => this.schedule(e.textEditor, SCROLL_DEBOUNCE_MS)),
            vscode.workspace.onDidChangeTextDocument(e => {
                for (const editor of vscode.window.visibleTextEditors) {
                    if (editor.document === e.document) {
                        this.schedule(editor, TYPE_DEBOUNCE_MS);
                    }
                }
            })
        );
    }

    /** Re-decorates every visible editor (after config reloads or setting changes). */
    refreshAll(): void {
        for (const editor of vscode.window.visibleTextEditors) {
            this.update(editor);
        }
    }

    private schedule(editor: vscode.TextEditor, delay: number): void {
        const existing = this.timers.get(editor);
        if (existing) {
            clearTimeout(existing);
        }
        this.timers.set(
            editor,
            setTimeout(() => {
                this.timers.delete(editor);
                this.update(editor);
            }, delay)
        );
    }

    /** Computes and applies decorations for a single editor. Exposed for tests. */
    update(editor: vscode.TextEditor): void {
        const doc = editor.document;
        const scheme = doc.uri.scheme;
        const docFsPath = extractDocumentFsPath(doc);
        if (
            !this.deps.enabled() ||
            !isSupportedLanguage(doc.languageId) ||
            scheme === 'output' ||
            scheme === 'debug' ||
            (docFsPath !== undefined && this.deps.isSkippedFile(docFsPath))
        ) {
            editor.setDecorations(this.decorationType, []);
            return;
        }

        const registry = this.deps.getRegistry();
        if (registry.ruleCount === 0 || registry.enumCount === 0) {
            editor.setDecorations(this.decorationType, []);
            return;
        }

        const parsed = this.deps.astCache.get(doc);
        if (!parsed || parsed.isMinifiedDocument) {
            editor.setDecorations(this.decorationType, []);
            return;
        }

        const relPath = toDocumentRelativePath(doc);
        const visible =
            editor.visibleRanges.length > 0
                ? editor.visibleRanges
                : [new vscode.Range(0, 0, Math.min(doc.lineCount - 1, VIEWPORT_BUFFER), 0)];

        const lines = new Set<number>();
        for (const r of visible) {
            const from = Math.max(0, r.start.line - VIEWPORT_BUFFER);
            const to = Math.min(doc.lineCount - 1, r.end.line + VIEWPORT_BUFFER);
            for (let l = from; l <= to; l++) {
                lines.add(l);
            }
        }

        const opts = this.deps.options();
        const decorations: vscode.DecorationOptions[] = [];

        for (const l of [...lines].sort((a, b) => a - b)) {
            const lineNodes = parsed.nodesByLine.get(l);
            if (!lineNodes || lineNodes.length === 0) {
                continue;
            }
            const line = doc.lineAt(l);
            const annotation = buildLineAnnotation(
                line.text,
                lineNodes,
                node => {
                    const hit = registry.lookupValue(relPath, node.path, node.valueKey);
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
                opts
            );
            if (!annotation) {
                continue;
            }
            decorations.push({
                range: line.range,
                renderOptions: {
                    after: {
                        contentText: annotation,
                        color: new vscode.ThemeColor('editorCodeLens.foreground'),
                        fontStyle: 'italic',
                        margin: '0 0 0 2em',
                    },
                },
            });
        }

        editor.setDecorations(this.decorationType, decorations);
    }

    dispose(): void {
        this.timers.forEach(t => clearTimeout(t));
        this.timers.clear();
        this.disposables.forEach(d => d.dispose());
    }
}
