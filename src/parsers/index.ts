/**
 * Unified parser facade for JSON, JSONC, and YAML documents.
 * Pure module (no `vscode` import).
 */

import { getJsonCursorContext, parseJsonDocument } from './jsonParser';
import { CursorContext, ParsedDocument, SupportedLanguage } from './types';
import { getYamlCursorContext, parseYamlDocument } from './yamlParser';

export * from './types';
export { findNodeAtOffset } from './jsonParser';

/** Returns true if a VS Code languageId is supported by this extension. */
export function isSupportedLanguage(languageId: string): languageId is SupportedLanguage {
    return languageId === 'json' || languageId === 'jsonc' || languageId === 'yaml';
}

/** Parses any supported document into normalized scalar nodes. */
export function parseStructuredDocument(text: string, language: SupportedLanguage): ParsedDocument {
    if (language === 'yaml') {
        return parseYamlDocument(text);
    }
    return parseJsonDocument(text, language);
}

/** Resolves the cursor path and value context for any supported document. */
export function getCursorContext(
    text: string,
    offset: number,
    language: SupportedLanguage,
    parsed?: ParsedDocument
): CursorContext | undefined {
    if (language === 'yaml') {
        return getYamlCursorContext(text, offset, parsed);
    }
    return getJsonCursorContext(text, offset, parsed);
}
