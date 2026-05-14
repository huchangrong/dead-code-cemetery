import { describe, it, expect } from 'vitest';
import {
  formatVersion,
  parseVersion,
  generateVersionHeader,
  selectVersion,
  isVersionCompatible,
  isCacheVersionCompatible,
  generateSchemaDoc,
  parseVersionArgs,
  CURRENT_VERSION,
  SUPPORTED_VERSIONS,
} from '../../src/utils/schema-version.js';

describe('schema-version', () => {
  // SubTask 22.14: Versioned output format unit tests

  describe('formatVersion', () => {
    it('should format version as v{major}.{minor}', () => {
      expect(formatVersion({ major: 1, minor: 0 })).toBe('v1.0');
      expect(formatVersion({ major: 2, minor: 3 })).toBe('v2.3');
    });
  });

  describe('parseVersion', () => {
    it('should parse version with v prefix', () => {
      const v = parseVersion('v1.0');
      expect(v).toEqual({ major: 1, minor: 0 });
    });

    it('should parse version without v prefix', () => {
      const v = parseVersion('2.3');
      expect(v).toEqual({ major: 2, minor: 3 });
    });

    it('should return null for invalid format', () => {
      expect(parseVersion('invalid')).toBeNull();
      expect(parseVersion('v1')).toBeNull();
      expect(parseVersion('1.2.3')).toBeNull();
    });
  });

  describe('generateVersionHeader', () => {
    it('should generate markdown header', () => {
      const header = generateVersionHeader('markdown');
      expect(header).toBe(`<!-- dead-code-cemetery-schema: ${formatVersion(CURRENT_VERSION)} -->`);
    });

    it('should generate HTML meta tag', () => {
      const header = generateVersionHeader('html');
      expect(header).toBe(`<meta name="dead-code-cemetery-schema" content="${formatVersion(CURRENT_VERSION)}">`);
    });

    it('should generate JSON meta object', () => {
      const header = generateVersionHeader('json');
      const parsed = JSON.parse(header);
      expect(parsed.type).toBe('meta');
      expect(parsed.schema).toBe(formatVersion(CURRENT_VERSION));
      expect(parsed.generatedAt).toBeDefined();
    });
  });

  describe('selectVersion', () => {
    it('should select exact version match', () => {
      const v = selectVersion('v1.0');
      expect(v).toEqual({ major: 1, minor: 0 });
    });

    it('should return null for unsupported major version', () => {
      const v = selectVersion('v99.0');
      expect(v).toBeNull();
    });

    it('should return latest minor for same major', () => {
      const v = selectVersion('v1.0');
      expect(v).not.toBeNull();
      expect(v!.major).toBe(1);
    });

    it('should return null for invalid format', () => {
      expect(selectVersion('invalid')).toBeNull();
    });
  });

  describe('isVersionCompatible', () => {
    it('should be compatible with same major version', () => {
      expect(isVersionCompatible({ major: 1, minor: 0 }, { major: 1, minor: 0 })).toBe(true);
      expect(isVersionCompatible({ major: 1, minor: 0 }, { major: 1, minor: 5 })).toBe(true);
    });

    it('should be incompatible with different major version', () => {
      expect(isVersionCompatible({ major: 1, minor: 0 }, { major: 2, minor: 0 })).toBe(false);
    });
  });

  describe('isCacheVersionCompatible', () => {
    it('should be compatible with current version', () => {
      expect(isCacheVersionCompatible(CURRENT_VERSION)).toBe(true);
    });

    it('should be compatible with same major different minor', () => {
      expect(isCacheVersionCompatible({ major: CURRENT_VERSION.major, minor: 999 })).toBe(true);
    });

    it('should be incompatible with different major', () => {
      expect(isCacheVersionCompatible({ major: CURRENT_VERSION.major + 1, minor: 0 })).toBe(false);
    });
  });

  describe('generateSchemaDoc', () => {
    it('should generate valid JSON', () => {
      const doc = generateSchemaDoc();
      const parsed = JSON.parse(doc);
      expect(parsed.title).toBeDefined();
      expect(parsed.version).toBeDefined();
      expect(parsed.properties).toBeDefined();
      expect(parsed.definitions).toBeDefined();
    });

    it('should include dead code item schema', () => {
      const doc = generateSchemaDoc();
      const parsed = JSON.parse(doc);
      expect(parsed.definitions.deadCodeItem).toBeDefined();
      expect(parsed.definitions.deadCodeItem.properties.id).toBeDefined();
      expect(parsed.definitions.deadCodeItem.properties.type).toBeDefined();
    });

    it('should include git trace item schema', () => {
      const doc = generateSchemaDoc();
      const parsed = JSON.parse(doc);
      expect(parsed.definitions.gitTraceItem).toBeDefined();
      expect(parsed.definitions.gitTraceItem.properties.author).toBeDefined();
    });
  });

  describe('parseVersionArgs', () => {
    it('should parse --output-version', () => {
      const result = parseVersionArgs(['--output-version', 'v1.0']);
      expect(result.outputVersion).toBe('v1.0');
    });

    it('should parse --schema-doc', () => {
      const result = parseVersionArgs(['--schema-doc']);
      expect(result.schemaDoc).toBe(true);
    });

    it('should default to no version and no schema doc', () => {
      const result = parseVersionArgs([]);
      expect(result.outputVersion).toBeUndefined();
      expect(result.schemaDoc).toBe(false);
    });

    it('should parse combined args', () => {
      const result = parseVersionArgs(['--output-version', 'v1.0', '--schema-doc']);
      expect(result.outputVersion).toBe('v1.0');
      expect(result.schemaDoc).toBe(true);
    });
  });

  describe('SUPPORTED_VERSIONS', () => {
    it('should include current version', () => {
      expect(SUPPORTED_VERSIONS).toContainEqual(CURRENT_VERSION);
    });

    it('should have at least one supported version', () => {
      expect(SUPPORTED_VERSIONS.length).toBeGreaterThan(0);
    });
  });
});
