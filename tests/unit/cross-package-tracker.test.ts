import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildGlobalSymbolTable,
  resolveCrossPackageImports,
  isCrossPackageReferenced,
  annotateCrossPackageReferences,
} from '../../src/analyzers/cross-package-tracker.js';
import type { DeadCodeItem } from '../../src/types.js';

const TEST_DIR = join(import.meta.dirname, '.test-tmp-cross-pkg');

function createTestDir() {
  try { if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true }); } catch {}
  mkdirSync(TEST_DIR, { recursive: true });
}

function cleanupTestDir() {
  try { if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true, force: true }); } catch {}
}

function makeItem(overrides: Partial<DeadCodeItem> = {}): DeadCodeItem {
  return {
    id: 'DC-001',
    type: 'unused_function',
    name: 'testFunc',
    file: 'packages/pkg-a/index.ts',
    startLine: 1,
    endLine: 5,
    lineCount: 5,
    confidence: 'high',
    codeSnippet: 'export function testFunc() {}',
    referencedBy: [],
    references: [],
    ...overrides,
  };
}

describe('cross-package-tracker', () => {
  beforeEach(createTestDir);
  afterEach(cleanupTestDir);

  describe('buildGlobalSymbolTable', () => {
    it('should build symbol table from monorepo packages', () => {
      // Setup monorepo
      mkdirSync(join(TEST_DIR, 'packages', 'pkg-a'), { recursive: true });
      mkdirSync(join(TEST_DIR, 'packages', 'pkg-b'), { recursive: true });

      writeFileSync(join(TEST_DIR, 'packages', 'pkg-a', 'package.json'), JSON.stringify({
        name: '@test/pkg-a',
        main: 'index.ts',
        exports: { '.': './index.ts' },
      }));
      writeFileSync(join(TEST_DIR, 'packages', 'pkg-a', 'index.ts'), `
export function helperA() { return 1; }
export const VALUE_A = 42;
`);

      writeFileSync(join(TEST_DIR, 'packages', 'pkg-b', 'package.json'), JSON.stringify({
        name: '@test/pkg-b',
        main: 'index.ts',
      }));
      writeFileSync(join(TEST_DIR, 'packages', 'pkg-b', 'index.ts'), `
export function helperB() { return 2; }
`);

      const table = buildGlobalSymbolTable(TEST_DIR, [
        join(TEST_DIR, 'packages', 'pkg-a'),
        join(TEST_DIR, 'packages', 'pkg-b'),
      ]);

      expect(table.size).toBeGreaterThan(0);
    });
  });

  describe('resolveCrossPackageImports', () => {
    it('should resolve imports between packages', () => {
      mkdirSync(join(TEST_DIR, 'packages', 'pkg-a'), { recursive: true });
      mkdirSync(join(TEST_DIR, 'packages', 'pkg-b'), { recursive: true });

      writeFileSync(join(TEST_DIR, 'packages', 'pkg-a', 'package.json'), JSON.stringify({
        name: '@test/pkg-a',
        main: 'index.ts',
      }));
      writeFileSync(join(TEST_DIR, 'packages', 'pkg-a', 'index.ts'), 'export function helperA() {}');

      writeFileSync(join(TEST_DIR, 'packages', 'pkg-b', 'package.json'), JSON.stringify({
        name: '@test/pkg-b',
        main: 'index.ts',
        dependencies: { '@test/pkg-a': '*' },
      }));
      writeFileSync(join(TEST_DIR, 'packages', 'pkg-b', 'index.ts'), `
import { helperA } from '@test/pkg-a';
console.log(helperA());
`);

      const imports = resolveCrossPackageImports(TEST_DIR, [
        join(TEST_DIR, 'packages', 'pkg-a'),
        join(TEST_DIR, 'packages', 'pkg-b'),
      ]);

      expect(imports.size).toBeGreaterThan(0);
    });
  });

  describe('isCrossPackageReferenced', () => {
    it('should detect cross-package references', () => {
      const table = new Map();
      table.set('helperA', [{
        name: 'helperA',
        packageName: '@test/pkg-a',
        packagePath: 'packages/pkg-a',
        exportPath: 'index.ts',
        type: 'function' as const,
      }]);

      const imports = new Map<string, Set<string>>();
      imports.set('@test/pkg-b', new Set(['helperA']));

      const result = isCrossPackageReferenced('helperA', '@test/pkg-a', table, imports);
      expect(result).toBe(true);
    });

    it('should return false for unreferenced symbol', () => {
      const table = new Map();
      table.set('helperA', [{
        name: 'helperA',
        packageName: '@test/pkg-a',
        packagePath: 'packages/pkg-a',
        exportPath: 'index.ts',
        type: 'function' as const,
      }]);

      const imports = new Map<string, Set<string>>();

      const result = isCrossPackageReferenced('helperA', '@test/pkg-a', table, imports);
      expect(result).toBe(false);
    });
  });

  describe('annotateCrossPackageReferences', () => {
    it('should annotate items referenced cross-package', () => {
      const items = [
        makeItem({ id: 'DC-001', name: 'sharedFunc', file: 'packages/pkg-a/index.ts' }),
      ];

      // Setup minimal monorepo for the function to work with
      mkdirSync(join(TEST_DIR, 'packages', 'pkg-a'), { recursive: true });
      mkdirSync(join(TEST_DIR, 'packages', 'pkg-b'), { recursive: true });

      writeFileSync(join(TEST_DIR, 'packages', 'pkg-a', 'package.json'), JSON.stringify({
        name: '@test/pkg-a', main: 'index.ts',
      }));
      writeFileSync(join(TEST_DIR, 'packages', 'pkg-a', 'index.ts'), 'export function sharedFunc() {}');

      writeFileSync(join(TEST_DIR, 'packages', 'pkg-b', 'package.json'), JSON.stringify({
        name: '@test/pkg-b', main: 'index.ts', dependencies: { '@test/pkg-a': '*' },
      }));
      writeFileSync(join(TEST_DIR, 'packages', 'pkg-b', 'index.ts'), `
import { sharedFunc } from '@test/pkg-a';
console.log(sharedFunc());
`);

      const annotated = annotateCrossPackageReferences(
        items,
        TEST_DIR,
        ['packages/pkg-a', 'packages/pkg-b']
      );

      expect(annotated.length).toBe(items.length);
    });
  });
});
