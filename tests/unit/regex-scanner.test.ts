import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { scanWithRegex } from '../../src/scanners/regex-scanner.js';

const TEST_DIR = join(import.meta.dirname, '.test-tmp-regex');

function createTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
  mkdirSync(TEST_DIR, { recursive: true });
}

function cleanupTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

describe('regex-scanner', () => {
  beforeEach(createTestDir);
  afterEach(cleanupTestDir);

  // SubTask 6.6: Generic regex scanner
  describe('scanWithRegex', () => {
    it('should detect unused functions in JS', () => {
      writeFileSync(join(TEST_DIR, 'app.js'), `
function usedFunc() { return 1; }
function unusedFunc() { return 2; }
console.log(usedFunc());
`);

      const items = scanWithRegex({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['javascript'],
      });

      expect(items.length).toBeGreaterThan(0);
      const unused = items.find(i => i.name === 'unusedFunc');
      expect(unused).toBeDefined();
      expect(unused?.type).toBe('unused_function');
    });

    it('should detect unused functions in Python', () => {
      writeFileSync(join(TEST_DIR, 'app.py'), `
def used_func():
    return 1

def unused_func():
    return 2

print(used_func())
`);

      const items = scanWithRegex({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['python'],
      });

      expect(items.length).toBeGreaterThan(0);
    });

    it('should detect unused variables', () => {
      writeFileSync(join(TEST_DIR, 'app.js'), `
const usedVar = 1;
const unusedVar = 2;
console.log(usedVar);
`);

      const items = scanWithRegex({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['javascript'],
      });

      const unused = items.find(i => i.name === 'unusedVar');
      expect(unused).toBeDefined();
    });

    it('should mark exported items as medium confidence', () => {
      writeFileSync(join(TEST_DIR, 'app.js'), `
export function unusedExport() { return 1; }
`);

      const items = scanWithRegex({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['javascript'],
      });

      const exported = items.find(i => i.name === 'unusedExport');
      if (exported) {
        expect(exported.confidence).toBe('medium');
        expect(exported.confidenceReason).toBe('exported_unused');
      }
    });

    it('should exclude exported items when excludeExports is true', () => {
      writeFileSync(join(TEST_DIR, 'app.js'), `
export function unusedExport() { return 1; }
function unusedPrivate() { return 2; }
`);

      const items = scanWithRegex({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: true,
        excludeTypes: false,
        languages: ['javascript'],
      });

      const exported = items.find(i => i.name === 'unusedExport');
      expect(exported).toBeUndefined();
    });

    it('should handle empty files', () => {
      writeFileSync(join(TEST_DIR, 'empty.js'), '');

      const items = scanWithRegex({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['javascript'],
      });

      expect(items).toHaveLength(0);
    });

    it('should handle multiple files', () => {
      writeFileSync(join(TEST_DIR, 'a.js'), 'function funcA() {}');
      writeFileSync(join(TEST_DIR, 'b.js'), 'function funcB() {}');

      const items = scanWithRegex({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['javascript'],
      });

      expect(items.length).toBeGreaterThan(0);
    });

    it('should respect exclude paths', () => {
      mkdirSync(join(TEST_DIR, 'vendor'));
      writeFileSync(join(TEST_DIR, 'vendor', 'lib.js'), 'function vendorFunc() {}');
      writeFileSync(join(TEST_DIR, 'app.js'), 'function appFunc() {}');

      const items = scanWithRegex({
        projectPath: TEST_DIR,
        excludePaths: ['vendor'],
        excludeExports: false,
        excludeTypes: false,
        languages: ['javascript'],
      });

      const vendorItem = items.find(i => i.file.includes('vendor'));
      expect(vendorItem).toBeUndefined();
    });

    it('should return empty for unsupported languages', () => {
      writeFileSync(join(TEST_DIR, 'app.java'), 'class App {}');

      const items = scanWithRegex({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['go'], // no Go files
      });

      expect(items).toHaveLength(0);
    });

    it('should detect cross-file references', () => {
      writeFileSync(join(TEST_DIR, 'utils.js'), 'function helper() { return 1; }');
      writeFileSync(join(TEST_DIR, 'app.js'), `
const { helper } = require('./utils');
console.log(helper());
`);

      const items = scanWithRegex({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['javascript'],
      });

      // helper should not be detected as unused since it's referenced
      const helper = items.find(i => i.name === 'helper');
      expect(helper).toBeUndefined();
    });
  });
});
