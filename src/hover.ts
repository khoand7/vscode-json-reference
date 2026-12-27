/**
 * HoverProvider for JSON, JSONC, and YAML enum values.
 * Displays the enum name, full meaning, matched path rule, config scope,
 * and a clickable "Open Definition" command link.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { extractDocumentFsPath, hoverEnabled, toDocumentRelativePath } from './config';
import { DocumentAstCache } from './documentCache';
import { ConfigScope, EnumRegistry } from './enumRegistry';
import { findNodeAtOffset, isSupportedLanguage } from './parsers';

function formatScopeLabel(scope: ConfigScope, filePath: string): string {
    switch (scope) {
        case 'custom':
            return `Custom config (${path.basename(filePath)})`;
        case 'project-vscode':
            return 'Project (.vscode/json-reference.json)';
        case 'project-root':
            return 'Project (.jsonreference)';
        case 'global':
            return `Global (${path.basename(filePath)})`;
    }
}

export class EnumHoverProvider implements vscode.HoverProvider {
    constructor(
        private readonly getRegistry: () => EnumRegistry,
        private readonly astCache: DocumentAstCache,
        private readonly isSkippedFile: (fsPath: string) => boolean
    ) {}

    provideHover(
        document: vscode.TextDocument,
        position: vscode.Position
    ): vscode.Hover | undefined {
        if (!hoverEnabled() || !isSupportedLanguage(document.languageId)) {
            return undefined;
        }
        const docFsPath = extractDocumentFsPath(document);
        if (docFsPath !== undefined && this.isSkippedFile(docFsPath)) {
            return undefined;
        }

        const parsed = this.astCache.get(document);
        if (!parsed) {
            return undefined;
        }

        const offset = document.offsetAt(position);
        const node = findNodeAtOffset(parsed, offset);
        if (!node) {
            return undefined;
        }

        const relPath = toDocumentRelativePath(document);

        const match = this.getRegistry().lookupValue(relPath, node.path, node.valueKey);
        if (!match) {
            return undefined;
        }

        const md = new vscode.MarkdownString();
        md.isTrusted = true;

        if (match.lookupBy === 'index') {
            md.appendMarkdown(`**${match.enumName}** \`[${match.lookupKey}]\`\n\n`);
            md.appendMarkdown(`**${match.meaning}**: \`${match.valueKey}\`\n\n`);
        } else {
            md.appendMarkdown(`**${match.enumName}** \`${match.valueKey}\`\n\n`);
            md.appendMarkdown(`${match.meaning}\n\n`);
        }
        md.appendMarkdown(`---\n\n`);

        const args = encodeURIComponent(
            JSON.stringify([match.definitionLocation.filePath, match.definitionLocation.line])
        );
        const openCmd = `command:jsonReference.openDefinition?${args}`;
        const scopeLabel = formatScopeLabel(
            match.definitionLocation.scope,
            match.definitionLocation.filePath
        );
        const modeSuffix = match.lookupBy === 'index' ? ' (by index)' : '';

        md.appendMarkdown(
            `Rule: \`${match.pattern}\`${modeSuffix} · ${scopeLabel} · [Open Definition](${openCmd})`
        );

        const range = new vscode.Range(
            new vscode.Position(node.line, node.column),
            new vscode.Position(node.endLine, node.endColumn)
        );
        return new vscode.Hover(md, range);
    }
}
