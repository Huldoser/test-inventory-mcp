import type { DiagnosticCode, DiagnosticLevel, TestRecord, TestState } from 'test-inventory';
import inventorySchema from 'test-inventory/schema/v1.json' with { type: 'json' };
import diffSchema from 'test-inventory/schema/diff-v1.json' with { type: 'json' };

export type JsonSchema = Record<string, unknown>;

const rawDefinitions = { ...inventorySchema.definitions, ...diffSchema.definitions } as Record<string, JsonSchema>;

export const DEFAULT_PICKED_FIELDS = [
  'fullName',
  'relativeFilePath',
  'lineStart',
  'state',
  'reason',
  'condition',
  'tags',
] as const;

export const GROUP_COUNTS = [
  'testCount',
  'activeCount',
  'skipCount',
  'fixmeCount',
  'todoCount',
  'expectedToFailCount',
  'notLoadedCount',
] as const;

/**
 * Strips nested prose descriptions and redundant numeric/regex bounds from nested `$ref` definitions, and collapses
 * draft-07 nullable primitive unions (`anyOf: [{ type: T }, { type: "null" }]` -> `{ type: [T, "null"] }`) so
 * `tools/list` stays compact while preserving structural validation.
 */
function compactSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compactSchema);
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([key]) => key !== 'description' && key !== 'pattern' && key !== 'minimum')
      .map(([key, item]) => [key, compactSchema(item)] as const);
    const out = Object.fromEntries(entries);
    if (Array.isArray(out.anyOf) && out.anyOf.length === 2) {
      const [first, second] = out.anyOf as [JsonSchema, JsonSchema];
      if (second.type === 'null' && Object.keys(second).length === 1 && typeof first.type === 'string') {
        const { type, ...rest } = first;
        delete out.anyOf;
        return { ...out, type: [type, 'null'], ...rest };
      }
    }
    return out;
  }
  return value;
}

/** The values an enum of test-inventory has now; its schema also accepts values added in later releases. */
function knownValues<T extends string>(name: string): [T, ...T[]] {
  const schema = rawDefinitions[name];
  const closed = (schema.anyOf as JsonSchema[] | undefined)?.[0] ?? schema;
  return closed.enum as [T, ...T[]];
}

export const TEST_STATES = knownValues<TestState>('TestState');
export const DIAGNOSTIC_LEVELS = knownValues<DiagnosticLevel>('DiagnosticLevel');
export const DIAGNOSTIC_CODES = knownValues<DiagnosticCode>('DiagnosticCode');
export const TEST_KEYS = Object.keys(rawDefinitions.TestRecord.properties as JsonSchema) as [
  keyof TestRecord,
  ...(keyof TestRecord)[],
];

export function ref(name: string): JsonSchema {
  return { $ref: `#/definitions/${name}` };
}

const baseDefinitions = Object.fromEntries(
  Object.entries(rawDefinitions).map(([name, schema]) => [name, compactSchema(schema) as JsonSchema]),
);

const testRecord = baseDefinitions.TestRecord as { properties: Record<string, JsonSchema>; required: string[] };
const diagnostic = baseDefinitions.Diagnostic as { properties: Record<string, JsonSchema>; required: string[] };

export const CHANGE_RECORD_FIELDS = [
  ...DEFAULT_PICKED_FIELDS,
  'bodyHash',
  'dependencyHash',
  'assertionCount',
  'weakAssertionCount',
  'vacuousAssertionCount',
  'unawaitedAssertionCount',
  'ineffectiveAssertionCount',
] as const;

const definitions: Record<string, JsonSchema> = {
  ...baseDefinitions,
  MetaValue: { type: ['string', 'number', 'boolean', 'array', 'object', 'null'] },
  RecordingSettings: { type: 'object', additionalProperties: true },
  Framework: { type: 'string', enum: knownValues('Framework') },
  TestState: { type: 'string', enum: TEST_STATES },
  StateSource: { type: 'string', enum: knownValues('StateSource') },
  SettingSource: { type: 'string', enum: knownValues('SettingSource') },
  MatchMethod: { type: 'string', enum: knownValues('MatchMethod') },
  ChangeKind: { type: 'string', enum: knownValues('ChangeKind') },
  // Open string unions in v1.json / diff-v1.json (`anyOf: [enum, { type: "string" }]`).
  DiagnosticCode: { type: 'string' },
  GuardrailKind: { type: 'string' },
  Group: {
    type: 'object',
    properties: {
      key: { type: 'string' },
      ...Object.fromEntries(GROUP_COUNTS.map((count) => [count, { type: 'integer' }])),
    },
    required: ['key', ...GROUP_COUNTS],
    additionalProperties: false,
  },
  RunnerSummary: {
    type: 'object',
    properties: {
      framework: ref('Framework'),
      frameworkVersion: { type: ['string', 'null'] },
      summary: ref('Summary'),
      configs: { type: 'array', items: ref('ConfigRecord') },
      scanErrors: { type: 'integer' },
    },
    required: ['framework', 'frameworkVersion', 'summary', 'configs', 'scanErrors'],
    additionalProperties: false,
  },
  StampedRunCommand: {
    type: 'object',
    properties: {
      framework: ref('Framework'),
      config: { type: ['string', 'null'] },
      projects: { type: 'array', items: { type: 'string' } },
      files: { type: 'array', items: { type: 'string' } },
      command: { type: 'string' },
      caveat: { type: ['string', 'null'] },
    },
    required: ['framework', 'config', 'projects', 'files', 'command', 'caveat'],
    additionalProperties: false,
  },
  DiffRunner: {
    type: 'object',
    properties: {
      framework: ref('Framework'),
      summary: ref('DiffSummary'),
      changeCount: { type: 'integer' },
      warnings: { type: 'array', items: { type: 'string' } },
    },
    required: ['framework', 'summary', 'changeCount', 'warnings'],
    additionalProperties: false,
  },
  PickedTest: {
    type: 'object',
    properties: {
      id: testRecord.properties.id,
      framework: ref('Framework'),
      ...Object.fromEntries(DEFAULT_PICKED_FIELDS.map((field) => [field, testRecord.properties[field]])),
    },
    required: ['id', 'framework'],
    additionalProperties: true,
  },
  ChangeTestRecord: {
    type: 'object',
    properties: {
      id: testRecord.properties.id,
      ...Object.fromEntries(CHANGE_RECORD_FIELDS.map((field) => [field, testRecord.properties[field]])),
    },
    required: ['id', ...CHANGE_RECORD_FIELDS],
    additionalProperties: true,
  },
  StampedTestRecord: {
    type: 'object',
    properties: {
      framework: ref('Framework'),
      ...testRecord.properties,
    },
    required: ['framework', ...testRecord.required],
    additionalProperties: false,
  },
  StampedDiagnostic: {
    type: 'object',
    properties: {
      framework: ref('Framework'),
      ...diagnostic.properties,
    },
    required: ['framework', ...diagnostic.required],
    additionalProperties: false,
  },
  StampedTestChange: {
    type: 'object',
    properties: {
      framework: ref('Framework'),
      kinds: { type: 'array', items: ref('ChangeKind') },
      changedFields: { type: 'array', items: { type: 'string' } },
      match: { anyOf: [ref('MatchMethod'), { type: 'null' }] },
      before: { anyOf: [ref('ChangeTestRecord'), { type: 'null' }] },
      after: { anyOf: [ref('ChangeTestRecord'), { type: 'null' }] },
    },
    required: ['framework', 'kinds', 'changedFields', 'match', 'before', 'after'],
    additionalProperties: false,
  },
  DiffSummary: compactSchema(
    (diffSchema.definitions.InventoryDiff.properties as Record<string, JsonSchema>).summary,
  ) as JsonSchema,
};

function collectRefs(value: unknown, found: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, found);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (key === '$ref') {
        const name = (item as string).replace('#/definitions/', '');
        if (!found.has(name)) {
          found.add(name);
          collectRefs(definitions[name], found);
        }
      } else {
        collectRefs(item, found);
      }
    }
  }
}

/**
 * The output schema of a tool: an object whose keys are all present, with compact structural `$ref` definitions from
 * test-inventory's schema.
 */
export function outputSchema(properties: Record<string, JsonSchema>): JsonSchema {
  const used = new Set<string>();
  collectRefs(properties, used);
  return {
    $schema: inventorySchema.$schema,
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
    definitions: Object.fromEntries([...used].sort().map((name) => [name, definitions[name]])),
  };
}
