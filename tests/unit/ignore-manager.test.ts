import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  loadIgnoreConfig,
  parseIgnoreComments,
  createIgnoreManager,
  filterIgnoredItems,
  type IgnorableItem,
} from '../../src/config/ignore-manager.js';

const TEST_DIR = join(import.meta.dirname, '.test-tmp-ignore');

function createTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
  mkdirSync(TEST_DIR, { recursive: true });
}

function cleanupTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

describe('ignore-manager', () => {
  beforeEach(createTestDir);
  afterEach(cleanupTestDir);

  // SubTask 22.12: Configuration whitelist and ignore comments unit tests

  describe('loadIgnoreConfig', () => {
    it('should return empty config when no .deadcodeignore exists', () => {
      const config = loadIgnoreConfig(TEST_DIR);
      expect(config.filePatterns).toEqual([]);
      expect(config.negationPatterns).toEqual([]);
      expect(config.symbolPatterns).toEqual([]);
    });

    it('should parse file patterns', () => {
      writeFileSync(join(TEST_DIR, '.deadcodeignore'), `
# Comment
src/legacy/
src/utils/compat.ts
`);
      const config = loadIgnoreConfig(TEST_DIR);
      expect(config.filePatterns).toContain('src/legacy/');
      expect(config.filePatterns).toContain('src/utils/compat.ts');
    });

    it('should parse negation patterns', () => {
      writeFileSync(join(TEST_DIR, '.deadcodeignore'), `
src/legacy/
!tests/
`);
      const config = loadIgnoreConfig(TEST_DIR);
      expect(config.negationPatterns).toContain('tests/');
    });

    it('should parse symbol-level ignores', () => {
      writeFileSync(join(TEST_DIR, '.deadcodeignore'), '# dead-code-ignore: legacyAuth,oldHelper\n');
      const config = loadIgnoreConfig(TEST_DIR);
      expect(config.symbolPatterns).toContain('legacyAuth');
      expect(config.symbolPatterns).toContain('oldHelper');
    });

    it('should skip comments and empty lines', () => {
      writeFileSync(join(TEST_DIR, '.deadcodeignore'), `
# This is a comment
src/legacy/

# Another comment
src/old.ts
`);
      const config = loadIgnoreConfig(TEST_DIR);
      expect(config.filePatterns).toHaveLength(2);
    });
  });

  describe('parseIgnoreComments', () => {
    it('should detect dead-code-ignore-next-line (JS/TS)', () => {
      const content = `
const x = 1;
// dead-code-ignore-next-line
const unused = 2;
const y = 3;
`;
      const result = parseIgnoreComments(content);
      expect(result.ignoredLines.has(4)).toBe(true); // line 4 is the unused line
      expect(result.ignoredLines.has(5)).toBe(false);
    });

    it('should detect dead-code-ignore-next (block comment)', () => {
      const content = `
const x = 1;
/* dead-code-ignore-next */
const unused = 2;
const y = 3;
`;
      const result = parseIgnoreComments(content);
      expect(result.ignoredLines.has(4)).toBe(true);
    });

    it('should detect dead-code-ignore-start/end range', () => {
      const content = `
const x = 1;
// dead-code-ignore-start
const a = 1;
const b = 2;
const c = 3;
// dead-code-ignore-end
const y = 4;
`;
      const result = parseIgnoreComments(content);
      expect(result.ignoredRanges).toHaveLength(1);
      expect(result.ignoredRanges[0].startLine).toBe(4); // line after start comment
      expect(result.ignoredRanges[0].endLine).toBe(6); // line before end comment
    });

    it('should handle Python-style comments', () => {
      const content = 'x = 1\n# dead-code-ignore-next-line\nunused = 2\ny = 3\n';
      const result = parseIgnoreComments(content);
      expect(result.ignoredLines.has(3)).toBe(true);
    });

    it('should handle unclosed range', () => {
      const content = 'const x = 1;\n// dead-code-ignore-start\nconst a = 1;\nconst b = 2;\n';
      const result = parseIgnoreComments(content);
      expect(result.ignoredRanges).toHaveLength(1);
      expect(result.ignoredRanges[0].startLine).toBe(3); // line after start comment
      // endLine should be the last line of the file
      expect(result.ignoredRanges[0].endLine).toBeGreaterThanOrEqual(4);
    });
  });

  describe('createIgnoreManager', () => {
    it('should create manager with no config', () => {
      const manager = createIgnoreManager(TEST_DIR);
      expect(manager.isFileIgnored('src/app.ts')).toBe(false);
    });

    it('should respect file patterns from .deadcodeignore', () => {
      writeFileSync(join(TEST_DIR, '.deadcodeignore'), 'src/legacy/\n');
      const manager = createIgnoreManager(TEST_DIR);
      expect(manager.isFileIgnored('src/legacy/old.ts')).toBe(true);
      expect(manager.isFileIgnored('src/modern/app.ts')).toBe(false);
    });

    it('should respect symbol patterns', () => {
      writeFileSync(join(TEST_DIR, '.deadcodeignore'), '# dead-code-ignore: legacyAuth\n');
      const manager = createIgnoreManager(TEST_DIR);
      expect(manager.isSymbolIgnored('legacyAuth', 'src/app.ts')).toBe(true);
      expect(manager.isSymbolIgnored('modernFunc', 'src/app.ts')).toBe(false);
    });

    it('should respect ignore comments in file contents', () => {
      const fileContents = new Map<string, string>();
      fileContents.set('src/app.ts', [
        'const x = 1;',
        '// dead-code-ignore-next-line',
        'const unused = 2;',
        'const y = 3;',
      ].join('\n'));

      const manager = createIgnoreManager(TEST_DIR, fileContents);
      expect(manager.isLineIgnored('src/app.ts', 3)).toBe(true);
      expect(manager.isLineIgnored('src/app.ts', 1)).toBe(false);
      expect(manager.isLineIgnored('src/app.ts', 4)).toBe(false);
    });
  });

  describe('filterIgnoredItems', () => {
    it('should filter out file-ignored items', () => {
      writeFileSync(join(TEST_DIR, '.deadcodeignore'), 'src/legacy/\n');
      const manager = createIgnoreManager(TEST_DIR);

      const items: IgnorableItem[] = [
        { name: 'oldFunc', file: 'src/legacy/old.ts', startLine: 1, endLine: 10 },
        { name: 'newFunc', file: 'src/modern/app.ts', startLine: 1, endLine: 5 },
      ];

      const filtered = filterIgnoredItems(items, manager);
      expect(filtered).toHaveLength(1);
      expect(filtered[0].name).toBe('newFunc');
    });

    it('should filter out symbol-ignored items', () => {
      writeFileSync(join(TEST_DIR, '.deadcodeignore'), '# dead-code-ignore: legacyAuth\n');
      const manager = createIgnoreManager(TEST_DIR);

      const items: IgnorableItem[] = [
        { name: 'legacyAuth', file: 'src/auth.ts', startLine: 1, endLine: 10 },
        { name: 'modernAuth', file: 'src/auth.ts', startLine: 20, endLine: 30 },
      ];

      const filtered = filterIgnoredItems(items, manager);
      expect(filtered).toHaveLength(1);
      expect(filtered[0].name).toBe('modernAuth');
    });

    it('should filter out line-ignored items', () => {
      const fileContents = new Map<string, string>();
      fileContents.set('src/app.ts', [
        'const x = 1;',
        '// dead-code-ignore-next-line',
        'const unused = 2;',
        'const y = 3;',
      ].join('\n'));

      const manager = createIgnoreManager(TEST_DIR, fileContents);

      const items: IgnorableItem[] = [
        { name: 'unused', file: 'src/app.ts', startLine: 3, endLine: 3 },
        { name: 'other', file: 'src/app.ts', startLine: 1, endLine: 1 },
      ];

      const filtered = filterIgnoredItems(items, manager);
      expect(filtered).toHaveLength(1);
      expect(filtered[0].name).toBe('other');
    });
  });
});
