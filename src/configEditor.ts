/**
 * Comment-preserving JSONC configuration editor powered by `jsonc-parser`.
 * Used by the "Bind Current Path to Enum…" command and config bootstrapping.
 *
 * Pure module (no `vscode` import) so it can be unit-tested with plain Node.
 */

import { applyEdits, modify, parse } from 'jsonc-parser';

import { EnumLookupMode, RawPathTarget } from './enumRegistry';

const FORMAT_OPTIONS = {
    tabSize: 2,
    insertSpaces: true,
    eol: '\n',
};

/** Starter template written when creating a brand-new project or global config file. */
export const DEFAULT_CONFIG_TEMPLATE = `{
  // Define reusable enum dictionaries (flat value -> meaning maps).
  "enums": {
    "OrderStatus": {
      "0": "Draft",
      "1": "Pending",
      "2": "Paid",
      "3": "Cancelled"
    }
  },
  // Map file globs and JSON/YAML paths to enum names above.
  "mappings": [
    {
      "fileMatch": ["**/*.json", "**/*.jsonc", "**/*.yaml", "**/*.yml"],
      "paths": {
        "$..orderStatus": "OrderStatus"
      }
    }
  ]
}
`;

export interface BindPathEditInput {
    /** Existing JSONC content of the config file (or empty string if new). */
    existingText: string;
    /** File glob pattern to match (e.g. `"data/orders/*.json"`). */
    fileMatch: string;
    /** Path pattern (e.g. `"$.orders[*].status"`). */
    pathPattern: string;
    /** Target enum name. */
    enumName: string;
    /** Lookup mode: `'value'` (default) or `'index'` for index-based arrays. */
    lookupBy?: EnumLookupMode;
    /** Optional initial enum entries to create when defining a brand-new enum. */
    newEnumEntries?: Record<string, string>;
}

/**
 * Parses a comma-separated list of index names (e.g. `"Clamp, UnClamp, Blow, Move"`)
 * into a 0-based enum map (`{ "0": "Clamp", "1": "UnClamp", ... }`).
 * Empty slots (e.g. `"Clamp, , Blow"`) are skipped while preserving subsequent indices.
 */
export function parseIndexLabelsInput(raw: string): Record<string, string> {
    const entries: Record<string, string> = {};
    const parts = raw.split(',');
    for (let i = 0; i < parts.length; i++) {
        const label = parts[i].trim();
        if (label) {
            entries[String(i)] = label;
        }
    }
    return entries;
}

function normalizeFileMatch(fm: unknown): string[] {
    if (typeof fm === 'string' && fm.trim()) {
        return [fm.trim()];
    }
    if (Array.isArray(fm)) {
        return fm.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map(x => x.trim());
    }
    return [];
}

/**
 * Inserts or updates an enum definition and a path mapping inside a JSONC config string
 * while preserving existing comments and formatting.
 */
export function upsertBindingInConfig(input: BindPathEditInput): string {
    let text = input.existingText.trim().length > 0 ? input.existingText : '{\n  "enums": {},\n  "mappings": []\n}\n';

    const parsed = parse(text) as {
        enums?: Record<string, Record<string, string>>;
        mappings?: Array<{ fileMatch?: string | string[]; paths?: Record<string, RawPathTarget> }>;
    } | undefined;

    // 1. Create or merge the enum block if new entries were supplied.
    if (input.newEnumEntries) {
        const existingEnum =
            parsed?.enums && Object.prototype.hasOwnProperty.call(parsed.enums, input.enumName)
                ? parsed.enums[input.enumName]
                : undefined;
        const merged = existingEnum
            ? { ...existingEnum, ...input.newEnumEntries }
            : input.newEnumEntries;
        const edits = modify(text, ['enums', input.enumName], merged, {
            formattingOptions: FORMAT_OPTIONS,
        });
        text = applyEdits(text, edits);
    }

    const pathTarget: RawPathTarget =
        input.lookupBy === 'index'
            ? { enum: input.enumName, by: 'index' }
            : input.enumName;

    // 2. Find an existing mapping block whose `fileMatch` contains the exact same single glob.
    const mappings = Array.isArray(parsed?.mappings) ? parsed!.mappings : [];
    const targetGlob = input.fileMatch.trim();
    const existingIndex = mappings.findIndex(m => {
        const globs = normalizeFileMatch(m?.fileMatch);
        return globs.length === 1 && globs[0] === targetGlob;
    });

    if (existingIndex >= 0) {
        const edits = modify(
            text,
            ['mappings', existingIndex, 'paths', input.pathPattern],
            pathTarget,
            { formattingOptions: FORMAT_OPTIONS }
        );
        text = applyEdits(text, edits);
    } else {
        const newRule = {
            fileMatch: [targetGlob],
            paths: {
                [input.pathPattern]: pathTarget,
            },
        };
        const edits = modify(text, ['mappings', mappings.length], newRule, {
            formattingOptions: FORMAT_OPTIONS,
        });
        text = applyEdits(text, edits);
    }

    return text.endsWith('\n') ? text : text + '\n';
}
