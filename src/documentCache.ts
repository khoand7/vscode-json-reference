/**
 * Per-document parsed AST cache keyed by `(document.uri, document.version)`.
 * Avoids re-parsing the same document across inline decoration, hover, and completion calls.
 */

import * as vscode from 'vscode';

import { maxFileSizeBytes } from './config';
import { ParsedDocument, isSupportedLanguage, parseStructuredDocument } from './parsers';

interface CacheEntry {
    version: number;
    parsed: ParsedDocument;
}

export class DocumentAstCache implements vscode.Disposable {
    private readonly cache = new Map<string, CacheEntry>();
    private readonly disposables: vscode.Disposable[] = [];

    constructor() {
        if (typeof vscode.workspace.onDidCloseTextDocument === 'function') {
            this.disposables.push(
                vscode.workspace.onDidCloseTextDocument(doc => {
                    this.cache.delete(doc.uri.toString());
                })
            );
        }
    }

    /**
     * Returns the parsed AST for `doc`, or `undefined` if the language is unsupported
     * or the document exceeds `jsonReference.maxFileSizeKb`.
     */
    get(doc: vscode.TextDocument): ParsedDocument | undefined {
        if (!isSupportedLanguage(doc.languageId)) {
            return undefined;
        }
        const key = doc.uri.toString();
        const existing = this.cache.get(key);
        if (existing && existing.version === doc.version) {
            return existing.parsed;
        }

        const text = doc.getText();
        if (Buffer.byteLength(text, 'utf8') > maxFileSizeBytes()) {
            this.cache.delete(key);
            return undefined;
        }

        const parsed = parseStructuredDocument(text, doc.languageId);
        this.cache.set(key, { version: doc.version, parsed });
        return parsed;
    }

    clear(): void {
        this.cache.clear();
    }

    dispose(): void {
        this.cache.clear();
        this.disposables.forEach(d => d.dispose());
    }
}
