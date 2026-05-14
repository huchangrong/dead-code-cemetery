// =============================================================================
// Schema Versioning (SubTask 21.1, 21.2, 21.3, 21.4)
// =============================================================================

export interface SchemaVersion {
  major: number;
  minor: number;
}

export const CURRENT_VERSION: SchemaVersion = { major: 1, minor: 0 };

export const SUPPORTED_VERSIONS: SchemaVersion[] = [
  { major: 1, minor: 0 },
];

// =============================================================================
// Version Formatting (SubTask 21.1)
// =============================================================================

export function formatVersion(version: SchemaVersion): string {
  return `v${version.major}.${version.minor}`;
}

export function parseVersion(versionStr: string): SchemaVersion | null {
  const match = versionStr.match(/^v?(\d+)\.(\d+)$/);
  if (!match) return null;
  return {
    major: parseInt(match[1], 10),
    minor: parseInt(match[2], 10),
  };
}

/**
 * Generate the schema version header for different output formats.
 */
export function generateVersionHeader(format: 'markdown' | 'html' | 'json'): string {
  const version = formatVersion(CURRENT_VERSION);

  switch (format) {
    case 'markdown':
      return `<!-- dead-code-cemetery-schema: ${version} -->`;
    case 'html':
      return `<meta name="dead-code-cemetery-schema" content="${version}">`;
    case 'json':
      return JSON.stringify({
        type: 'meta',
        schema: version,
        generatedAt: new Date().toISOString(),
      });
  }
}

// =============================================================================
// Version Selection (SubTask 21.2)
// =============================================================================

export function selectVersion(requestedVersion: string): SchemaVersion | null {
  const parsed = parseVersion(requestedVersion);
  if (!parsed) {
    return null;
  }

  // Check if the requested version is supported
  const supported = SUPPORTED_VERSIONS.find(
    (v) => v.major === parsed.major && v.minor === parsed.minor
  );

  if (supported) {
    return supported;
  }

  // For backward compatibility: if major matches, use the latest minor
  const majorMatch = SUPPORTED_VERSIONS.filter((v) => v.major === parsed.major);
  if (majorMatch.length > 0) {
    // Use the latest minor for this major
    return majorMatch.reduce((latest, v) =>
      v.minor > latest.minor ? v : latest
    );
  }

  return null;
}

// =============================================================================
// Version Compatibility Check (SubTask 21.3)
// =============================================================================

/**
 * Check if two versions are compatible.
 * Compatible means: same major version.
 */
export function isVersionCompatible(v1: SchemaVersion, v2: SchemaVersion): boolean {
  return v1.major === v2.major;
}

/**
 * Check if a cached version is compatible with the current version.
 * Used when reading .deadcodecache files.
 */
export function isCacheVersionCompatible(cachedVersion: SchemaVersion): boolean {
  return isVersionCompatible(cachedVersion, CURRENT_VERSION);
}

// =============================================================================
// JSON Schema Documentation (SubTask 21.4)
// =============================================================================

export function generateSchemaDoc(): string {
  return JSON.stringify({
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'Dead Code Cemetery Report Schema',
    description: 'Schema for dead-code-cemetery report output',
    version: formatVersion(CURRENT_VERSION),
    type: 'object',
    properties: {
      skill: { type: 'string', const: 'dead-code-cemetery' },
      version: { type: 'string' },
      status: {
        type: 'string',
        enum: ['success', 'partial', 'failed'],
      },
      params: {
        type: 'object',
        properties: {
          projectPath: { type: 'string' },
          language: {
            type: 'string',
            enum: ['javascript', 'typescript', 'python', 'go', 'rust'],
          },
          excludePaths: { type: 'array', items: { type: 'string' } },
          outputFormat: {
            type: 'string',
            enum: ['markdown', 'html'],
          },
          outputPath: { type: 'string' },
          since: { type: 'string' },
          excludeExports: { type: 'boolean' },
          excludeTypes: { type: 'boolean' },
          perPackage: { type: 'boolean' },
          includeTests: { type: 'boolean' },
          crossPackage: { type: 'boolean' },
        },
        required: ['projectPath'],
      },
      phases: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            phase: { type: 'number' },
            status: {
              type: 'string',
              enum: ['success', 'skipped', 'failed'],
            },
            message: { type: 'string' },
          },
          required: ['phase', 'status', 'message'],
        },
      },
      output: { type: 'string' },
      warnings: { type: 'array', items: { type: 'string' } },
      errors: { type: 'array', items: { type: 'string' } },
    },
    required: ['skill', 'version', 'status', 'params', 'phases', 'output'],

    // Dead Code Item Schema
    definitions: {
      deadCodeItem: {
        type: 'object',
        properties: {
          id: { type: 'string', pattern: '^DC-\\d{3,}$' },
          type: {
            type: 'string',
            enum: [
              'unused_function',
              'unused_variable',
              'unused_file',
              'dead_branch',
              'deprecated_config',
            ],
          },
          name: { type: 'string' },
          file: { type: 'string' },
          startLine: { type: 'number', minimum: 1 },
          endLine: { type: 'number', minimum: 1 },
          lineCount: { type: 'number', minimum: 1 },
          confidence: {
            type: 'string',
            enum: ['high', 'medium'],
          },
          confidenceReason: {
            type: 'string',
            enum: [
              'dynamic_call',
              'dynamic_import',
              'global_registration',
              'exported_unused',
              'decorator_registration',
              'dynamic_call_resolved',
              'dynamic_call_unresolved',
              'event_handler',
              'callback_registered',
              'cross_package_reference',
              'deprecated_config_file',
            ],
          },
          codeSnippet: { type: 'string' },
          referencedBy: { type: 'array', items: { type: 'string' } },
          references: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'type', 'name', 'file', 'startLine', 'endLine', 'lineCount', 'confidence'],
      },
      gitTraceItem: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          author: { type: 'string' },
          createdAt: { type: 'string', nullable: true },
          creationCommit: { type: 'string', nullable: true },
          creationMessage: { type: 'string', nullable: true },
          diedAt: { type: 'string', nullable: true },
          deathCommit: { type: 'string', nullable: true },
          deathMessage: { type: 'string', nullable: true },
          lifespanDays: { type: 'number', minimum: 0 },
          keyModifications: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                commit: { type: 'string' },
                date: { type: 'string' },
                author: { type: 'string' },
                message: { type: 'string' },
                linesChanged: { type: 'number' },
              },
            },
          },
          isRenamed: { type: 'boolean' },
          renamedTo: { type: 'string', nullable: true },
          traceStatus: {
            type: 'string',
            enum: ['ok', 'git_unavailable', 'trace_failed', 'not_in_git', 'early_than_range'],
          },
        },
        required: ['id', 'lifespanDays', 'traceStatus'],
      },
    },
  }, null, 2);
}

// =============================================================================
// CLI Argument Parsing (SubTask 21.2)
// =============================================================================

export function parseVersionArgs(args: string[]): {
  outputVersion?: string;
  schemaDoc: boolean;
} {
  let outputVersion: string | undefined;
  let schemaDoc = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--output-version' && args[i + 1]) {
      outputVersion = args[++i];
    }
    if (args[i] === '--schema-doc') {
      schemaDoc = true;
    }
  }

  return { outputVersion, schemaDoc };
}
