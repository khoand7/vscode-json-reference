/**
 * Enum registry & rule resolver.
 *
 * Merges configuration layers in strict priority order:
 *   1. Custom `jsonReference.configFile` (if explicitly configured)
 *   2. Project `.vscode/json-reference.json`
 *   3. Project `.jsonreference`
 *   4. Global `~/.jsonreference` (or `jsonReference.globalConfigFile`)
 *
 * Pure module (no `vscode` import) so it can be unit-tested with plain Node.
 */

import { Node as JsonNode, ParseError, parseTree } from 'jsonc-parser';

import { LineIndex, PathSegment } from './parsers/types';
import {
    CompiledPathPattern,
    compileGlob,
    compilePathPattern,
    matchPath,
    normalizeRelativePath,
} from './pathMatcher';

export type ConfigScope = 'custom' | 'project-vscode' | 'project-root' | 'global';

/** Whether an enum rule looks up by the scalar's value or by its array index. */
export type EnumLookupMode = 'value' | 'index';

export interface DefinitionLocation {
    filePath: string;
    /** 0-indexed line number in `filePath`. */
    line: number;
    scope: ConfigScope;
}

export interface EnumValueEntry {
    valueKey: string;
    meaning: string;
    location: DefinitionLocation;
}

export interface EnumDefinition {
    name: string;
    /** Map from raw stringified value (e.g. `"1"`, `"ADM"`) to entry. */
    entries: Map<string, EnumValueEntry>;
    /** Location of the highest-priority enum block definition. */
    location: DefinitionLocation;
}

export type RawPathTarget = string | { enum: string; by?: EnumLookupMode };

export interface RawMappingRule {
    fileMatch?: string | string[];
    paths: Record<string, RawPathTarget>;
}

export interface RawConfigDocument {
    enums?: Record<string, Record<string, unknown>>;
    mappings?: RawMappingRule[];
}

export interface ConfigLayerInput {
    filePath: string;
    scope: ConfigScope;
    /** Higher priority number wins (e.g. custom=40, project-vscode=30, project-root=20, global=10). */
    priority: number;
    /** Raw JSONC text of the config file. */
    text: string;
}

export interface CompiledMappingRule {
    scope: ConfigScope;
    priority: number;
    configPath: string;
    fileMatchers: Array<{ raw: string; regex: RegExp; specificity: number }>;
    pathPattern: CompiledPathPattern;
    enumName: string;
    lookupBy: EnumLookupMode;
}

export interface ResolvedMapping {
    enumName: string;
    lookupBy: EnumLookupMode;
    pattern: string;
    scope: ConfigScope;
    configPath: string;
    enumDef: EnumDefinition;
}

export interface ResolvedEnumMatch extends ResolvedMapping {
    /** Key used to look up the enum entry (scalar value when `by: 'value'`, array index when `by: 'index'`). */
    lookupKey: string;
    /** Stringified scalar value in the document (e.g. `"1"`, `"true"`, `"ADM"`). */
    valueKey: string;
    meaning: string;
    definitionLocation: DefinitionLocation;
}

export interface ParseConfigLayerResult {
    enums: Map<string, EnumDefinition>;
    rules: CompiledMappingRule[];
    warnings: string[];
}

function findPropertyNode(obj: JsonNode | undefined, key: string): JsonNode | undefined {
    if (!obj || obj.type !== 'object' || !obj.children) {
        return undefined;
    }
    for (const prop of obj.children) {
        if (prop.type === 'property' && prop.children && prop.children.length >= 2) {
            if (prop.children[0].value === key) {
                return prop;
            }
        }
    }
    return undefined;
}

/**
 * Parses a single JSONC config file into enums (with exact definition line numbers)
 * and compiled mapping rules.
 */
export function parseConfigLayer(layer: ConfigLayerInput): ParseConfigLayerResult {
    const warnings: string[] = [];
    const enums = new Map<string, EnumDefinition>();
    const rules: CompiledMappingRule[] = [];

    const errors: ParseError[] = [];
    const root = parseTree(layer.text, errors, {
        allowTrailingComma: true,
        disallowComments: false,
    });

    if (!root || root.type !== 'object') {
        warnings.push(`Config file ${layer.filePath} must contain a JSON object.`);
        return { enums, rules, warnings };
    }
    if (errors.length > 0) {
        warnings.push(`Config file ${layer.filePath} has ${errors.length} JSON syntax error(s); parsed best-effort.`);
    }

    const lineIndex = new LineIndex(layer.text);

    // 1. Parse `enums`: flat key-value string maps.
    const enumsProp = findPropertyNode(root, 'enums');
    const enumsObj = enumsProp?.children?.[1];
    if (enumsObj && enumsObj.type === 'object' && enumsObj.children) {
        for (const enumProp of enumsObj.children) {
            if (enumProp.type !== 'property' || !enumProp.children || enumProp.children.length < 2) {
                continue;
            }
            const enumName = String(enumProp.children[0].value ?? '').trim();
            const enumValNode = enumProp.children[1];
            if (!enumName || enumValNode.type !== 'object' || !enumValNode.children) {
                continue;
            }
            const enumLine = lineIndex.positionAt(enumProp.children[0].offset).line;
            const entries = new Map<string, EnumValueEntry>();

            for (const entryProp of enumValNode.children) {
                if (entryProp.type !== 'property' || !entryProp.children || entryProp.children.length < 2) {
                    continue;
                }
                const keyNode = entryProp.children[0];
                const valNode = entryProp.children[1];
                const keyStr = String(keyNode.value ?? '');
                if (
                    valNode.type !== 'string' &&
                    valNode.type !== 'number' &&
                    valNode.type !== 'boolean'
                ) {
                    continue;
                }
                const meaning = String(valNode.value);
                const entryLine = lineIndex.positionAt(keyNode.offset).line;
                entries.set(keyStr, {
                    valueKey: keyStr,
                    meaning,
                    location: { filePath: layer.filePath, line: entryLine, scope: layer.scope },
                });
            }

            enums.set(enumName, {
                name: enumName,
                entries,
                location: { filePath: layer.filePath, line: enumLine, scope: layer.scope },
            });
        }
    }

    // 2. Parse `mappings`: array of `{ fileMatch?, paths }`.
    const mappingsProp = findPropertyNode(root, 'mappings');
    const mappingsArr = mappingsProp?.children?.[1];
    if (mappingsArr && mappingsArr.type === 'array' && mappingsArr.children) {
        for (const item of mappingsArr.children) {
            if (item.type !== 'object' || !item.children) {
                continue;
            }

            const fileMatchPatterns: string[] = [];
            const fmProp = findPropertyNode(item, 'fileMatch');
            const fmVal = fmProp?.children?.[1];
            if (fmVal) {
                if (fmVal.type === 'string' && typeof fmVal.value === 'string' && fmVal.value.trim()) {
                    fileMatchPatterns.push(fmVal.value.trim());
                } else if (fmVal.type === 'array' && fmVal.children) {
                    for (const el of fmVal.children) {
                        if (el.type === 'string' && typeof el.value === 'string' && el.value.trim()) {
                            fileMatchPatterns.push(el.value.trim());
                        }
                    }
                }
            }
            // Default to matching all files if `fileMatch` is omitted.
            if (fileMatchPatterns.length === 0) {
                fileMatchPatterns.push('**/*');
            }

            const compiledGlobs = fileMatchPatterns.map(raw => ({ raw, ...compileGlob(raw) }));

            const pathsProp = findPropertyNode(item, 'paths');
            const pathsObj = pathsProp?.children?.[1];
            if (!pathsObj || pathsObj.type !== 'object' || !pathsObj.children) {
                continue;
            }

            for (const pProp of pathsObj.children) {
                if (pProp.type !== 'property' || !pProp.children || pProp.children.length < 2) {
                    continue;
                }
                const rawPath = String(pProp.children[0].value ?? '').trim();
                const targetNode = pProp.children[1];
                let enumName = '';
                let lookupBy: EnumLookupMode = 'value';

                if (targetNode.type === 'string' && typeof targetNode.value === 'string') {
                    enumName = targetNode.value.trim();
                } else if (targetNode.type === 'object' && targetNode.children) {
                    const enumProp = findPropertyNode(targetNode, 'enum');
                    const byProp = findPropertyNode(targetNode, 'by');
                    if (enumProp?.children?.[1]?.type === 'string') {
                        enumName = String(enumProp.children[1].value ?? '').trim();
                    }
                    if (byProp?.children?.[1]?.type === 'string') {
                        const rawBy = String(byProp.children[1].value ?? '').trim();
                        if (rawBy === 'index' || rawBy === 'value') {
                            lookupBy = rawBy;
                        } else {
                            warnings.push(
                                `Unknown "by" mode "${rawBy}" for path "${rawPath}" in ${layer.filePath}; expected "value" or "index".`
                            );
                        }
                    }
                }

                if (!rawPath || !enumName) {
                    continue;
                }
                let effectiveRawPath = rawPath;
                if (lookupBy === 'index' && !rawPath.endsWith(']')) {
                    effectiveRawPath = `${rawPath}[*]`;
                }
                const compiledPath = compilePathPattern(effectiveRawPath);
                if (!compiledPath) {
                    warnings.push(`Invalid path pattern "${rawPath}" in ${layer.filePath}.`);
                    continue;
                }
                rules.push({
                    scope: layer.scope,
                    priority: layer.priority,
                    configPath: layer.filePath,
                    fileMatchers: compiledGlobs,
                    pathPattern: compiledPath,
                    enumName,
                    lookupBy,
                });
            }
        }
    }

    return { enums, rules, warnings };
}

/**
 * Merged registry of all loaded config layers, ready for fast path & value lookups.
 */
export class EnumRegistry {
    private readonly enums = new Map<string, EnumDefinition>();
    private readonly rules: CompiledMappingRule[] = [];
    public readonly warnings: string[] = [];

    constructor(layers: ConfigLayerInput[] = []) {
        // Sort ascending by priority so higher-priority layers overwrite lower-priority entries.
        const sorted = [...layers].sort((a, b) => a.priority - b.priority);

        for (const layer of sorted) {
            const parsed = parseConfigLayer(layer);
            this.warnings.push(...parsed.warnings);

            for (const [name, def] of parsed.enums) {
                const existing = this.enums.get(name);
                if (!existing) {
                    this.enums.set(name, {
                        name,
                        entries: new Map(def.entries),
                        location: def.location,
                    });
                } else {
                    // Key-level merge: higher-priority layer overrides matching keys and inherits others.
                    for (const [k, v] of def.entries) {
                        existing.entries.set(k, v);
                    }
                    existing.location = def.location;
                }
            }

            this.rules.push(...parsed.rules);
        }

        // Pre-sort rules by scope priority DESC, then path specificity DESC.
        this.rules.sort((a, b) => {
            if (b.priority !== a.priority) {
                return b.priority - a.priority;
            }
            return b.pathPattern.specificity - a.pathPattern.specificity;
        });
    }

    /** Total number of distinct enum definitions loaded. */
    get enumCount(): number {
        return this.enums.size;
    }

    /** Total number of compiled path mapping rules. */
    get ruleCount(): number {
        return this.rules.length;
    }

    /** Returns all enum definitions sorted alphabetically by name. */
    allEnums(): EnumDefinition[] {
        return [...this.enums.values()].sort((a, b) => a.name.localeCompare(b.name));
    }

    /** Gets a specific enum definition by name. */
    getEnum(name: string): EnumDefinition | undefined {
        return this.enums.get(name);
    }

    /**
     * Resolves the highest-priority enum mapping for `(relativeFilePath, path)`.
     * Returns `undefined` if no rule matches or the target enum is not defined.
     */
    resolveMapping(relativeFilePath: string, path: PathSegment[]): ResolvedMapping | undefined {
        if (this.rules.length === 0 || path.length === 0) {
            return undefined;
        }
        const normFile = normalizeRelativePath(relativeFilePath);
        const fileName = normFile.includes('/') ? normFile.slice(normFile.lastIndexOf('/') + 1) : normFile;

        let bestRule: CompiledMappingRule | undefined;
        let bestFileSpec = -Infinity;

        for (const rule of this.rules) {
            // Since rules are sorted by (priority DESC, pathSpecificity DESC),
            // once we have a match from a higher priority or higher path specificity,
            // we can stop if priority drops.
            if (bestRule && rule.priority < bestRule.priority) {
                break;
            }
            if (
                bestRule &&
                rule.priority === bestRule.priority &&
                rule.pathPattern.specificity < bestRule.pathPattern.specificity
            ) {
                break;
            }

            if (!matchPath(rule.pathPattern, path)) {
                continue;
            }

            // Check if any fileMatch glob matches either the relative path or basename (for simple patterns like `*.json`).
            let matchedSpec = -Infinity;
            for (const fm of rule.fileMatchers) {
                const matches = fm.regex.test(normFile) || (!fm.raw.includes('/') && fm.regex.test(fileName));
                if (matches && fm.specificity > matchedSpec) {
                    matchedSpec = fm.specificity;
                }
            }
            if (matchedSpec === -Infinity) {
                continue;
            }

            const enumDef = this.enums.get(rule.enumName);
            if (!enumDef) {
                continue;
            }

            if (!bestRule || matchedSpec > bestFileSpec) {
                bestRule = rule;
                bestFileSpec = matchedSpec;
            }
        }

        if (!bestRule) {
            return undefined;
        }
        const enumDef = this.enums.get(bestRule.enumName)!;
        return {
            enumName: bestRule.enumName,
            lookupBy: bestRule.lookupBy,
            pattern: bestRule.pathPattern.raw,
            scope: bestRule.scope,
            configPath: bestRule.configPath,
            enumDef,
        };
    }

    /**
     * Resolves both the mapping and the specific enum entry meaning.
     * For `by: "value"`, looks up `valueKey`; for `by: "index"`, looks up the element's array index.
     * Returns `undefined` if the path is unmapped or the key is not in the enum.
     */
    lookupValue(
        relativeFilePath: string,
        path: PathSegment[],
        valueKey: string
    ): ResolvedEnumMatch | undefined {
        const mapping = this.resolveMapping(relativeFilePath, path);
        if (!mapping) {
            return undefined;
        }

        let lookupKey = valueKey;
        if (mapping.lookupBy === 'index') {
            const lastSeg = path.length > 0 ? path[path.length - 1] : undefined;
            if (typeof lastSeg !== 'number') {
                return undefined;
            }
            lookupKey = String(lastSeg);
        }

        const entry = mapping.enumDef.entries.get(lookupKey);
        if (!entry) {
            return undefined;
        }
        return {
            ...mapping,
            lookupKey,
            valueKey,
            meaning: entry.meaning,
            definitionLocation: entry.location,
        };
    }
}
