/**
 * CompletionItemProvider for JSON, JSONC, and YAML enum values.
 * Suggests all defined enum values at mapped paths, searchable by both raw value
 * and human-readable meaning, formatted appropriately for the target language.
 */

import * as vscode from 'vscode';

import { completionEnabled, toRelativeFilePath } from './config';
import { DocumentAstCache } from './documentCache';
import { EnumRegistry } from './enumRegistry';
import { SupportedLanguage, getCursorContext, isSupportedLanguage } from './parsers';

const NUMERIC_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const YAML_NEEDS_QUOTES_RE = /^[\s#\-?:,\[\]{}&*!|>'"%@`]|[:#]\s|\s$/;

/**
 * Formats an enum value for insertion into JSON/JSONC or YAML.
 *
 * - In JSON/JSONC:
 *   - If the cursor is already inside quotes (`"..."`), inserts the raw text (or replaces the full quoted token).
 *   - Numeric and boolean literals are inserted unquoted unless the cursor is already inside a string.
 *   - All other values are JSON-quoted.
 * - In YAML:
 *   - Plain scalars are inserted unquoted; values containing YAML-special characters are double-quoted.
 */
export function formatCompletionInsertText(
    valueKey: string,
    language: SupportedLanguage,
    inString: boolean
): string {
    if (language === 'yaml') {
        if (inString) {
            return JSON.stringify(valueKey);
        }
        if (valueKey === '' || YAML_NEEDS_QUOTES_RE.test(valueKey)) {
            return JSON.stringify(valueKey);
        }
        return valueKey;
    }

    // JSON / JSONC
    if (inString) {
        return JSON.stringify(valueKey);
    }
    if (valueKey === 'true' || valueKey === 'false' || NUMERIC_RE.test(valueKey)) {
        return valueKey;
    }
    return JSON.stringify(valueKey);
}

export class EnumCompletionProvider implements vscode.CompletionItemProvider {
    constructor(
        private readonly getRegistry: () => EnumRegistry,
        private readonly astCache: DocumentAstCache,
        private readonly isSkippedFile: (fsPath: string) => boolean
    ) {}

    provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position
    ): vscode.CompletionItem[] | undefined {
        if (!completionEnabled() || !isSupportedLanguage(document.languageId)) {
            return undefined;
        }
        if (document.uri.scheme === 'file' && this.isSkippedFile(document.uri.fsPath)) {
            return undefined;
        }

        const registry = this.getRegistry();
        if (registry.ruleCount === 0 || registry.enumCount === 0) {
            return undefined;
        }

        const text = document.getText();
        const offset = document.offsetAt(position);
        const parsed = this.astCache.get(document);
        const ctx = getCursorContext(text, offset, document.languageId, parsed);
        if (!ctx || !ctx.inValuePosition || ctx.path.length === 0) {
            return undefined;
        }

        const relPath =
            document.uri.scheme === 'file'
                ? toRelativeFilePath(document.uri.fsPath)
                : document.fileName;

        const mapping = registry.resolveMapping(relPath, ctx.path);
        if (!mapping) {
            return undefined;
        }

        const replaceRange = new vscode.Range(
            document.positionAt(ctx.replaceOffset),
            document.positionAt(ctx.replaceOffset + ctx.replaceLength)
        );

        const items: vscode.CompletionItem[] = [];
        let index = 0;

        for (const entry of mapping.enumDef.entries.values()) {
            const insertText = formatCompletionInsertText(
                entry.valueKey,
                document.languageId,
                ctx.inString
            );

            const item = new vscode.CompletionItem(
                {
                    label: entry.valueKey,
                    description: entry.meaning,
                },
                vscode.CompletionItemKind.EnumMember
            );

            item.insertText = insertText;
            item.range = replaceRange;
            item.detail = `${mapping.enumName}: ${entry.meaning}`;
            item.filterText = `${entry.valueKey} ${entry.meaning}`;
            item.sortText = String(index++).padStart(5, '0');

            const docMd = new vscode.MarkdownString();
            docMd.appendMarkdown(`**${mapping.enumName}** \`${entry.valueKey}\`\n\n${entry.meaning}`);
            item.documentation = docMd;

            items.push(item);
        }

        return items;
    }
}
