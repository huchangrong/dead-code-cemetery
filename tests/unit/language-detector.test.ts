import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { detectLanguages, getFileExtension, getLanguageForFile, isSourceFile, isTestFile, isConfigFile } from '../../src/analyzers/language-detector.js';

const TEST_DIR = join(import.meta.dirname, '.test-tmp-lang-detector');

function createTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
  mkdirSync(TEST_DIR, { recursive: true });
}

function cleanupTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

describe('language-detector', () => {
  beforeEach(createTestDir);
  afterEach(cleanupTestDir);

  // SubTask 6.1: Language auto-detection
  describe('detectLanguages', () => {
    it('should detect JavaScript from package.json', () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      const result = detectLanguages(TEST_DIR);
      expect(result.languages).toContain('javascript');
    });

    it('should detect TypeScript from package.json + tsconfig.json', () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      const result = detectLanguages(TEST_DIR);
      expect(result.languages).toContain('typescript');
    });

    it('should detect TypeScript from package.json with typescript dependency', () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test","devDependencies":{"typescript":"^5.0.0"}}');
      const result = detectLanguages(TEST_DIR);
      expect(result.languages).toContain('typescript');
    });

    it('should detect Python from requirements.txt', () => {
      writeFileSync(join(TEST_DIR, 'requirements.txt'), 'flask==2.0.0');
      const result = detectLanguages(TEST_DIR);
      expect(result.languages).toContain('python');
    });

    it('should detect Python from pyproject.toml', () => {
      writeFileSync(join(TEST_DIR, 'pyproject.toml'), '[project]\nname="test"');
      const result = detectLanguages(TEST_DIR);
      expect(result.languages).toContain('python');
    });

    it('should detect Go from go.mod', () => {
      writeFileSync(join(TEST_DIR, 'go.mod'), 'module example.com/test');
      const result = detectLanguages(TEST_DIR);
      expect(result.languages).toContain('go');
    });

    it('should detect Rust from Cargo.toml', () => {
      writeFileSync(join(TEST_DIR, 'Cargo.toml'), '[package]\nname="test"');
      const result = detectLanguages(TEST_DIR);
      expect(result.languages).toContain('rust');
    });

    it('should detect multiple languages in a multi-language project', () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'requirements.txt'), 'flask==2.0.0');
      const result = detectLanguages(TEST_DIR);
      expect(result.languages).toContain('javascript');
      expect(result.languages).toContain('python');
    });

    it('should return empty languages for empty directory', () => {
      const result = detectLanguages(TEST_DIR);
      expect(result.languages).toHaveLength(0);
    });

    it('should detect monorepo from pnpm-workspace.yaml', () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"');
      const result = detectLanguages(TEST_DIR);
      expect(result.isMonorepo).toBe(true);
      expect(result.monorepoType).toBe('pnpm');
    });

    it('should detect monorepo from lerna.json', () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'lerna.json'), '{"packages":["packages/*"]}');
      const result = detectLanguages(TEST_DIR);
      expect(result.isMonorepo).toBe(true);
      expect(result.monorepoType).toBe('lerna');
    });

    it('should detect monorepo from package.json workspaces', () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test","workspaces":["packages/*"]}');
      const result = detectLanguages(TEST_DIR);
      expect(result.isMonorepo).toBe(true);
      expect(result.monorepoType).toBe('npm');
    });
  });

  describe('getFileExtension', () => {
    it('should return extension with dot', () => {
      expect(getFileExtension('file.ts')).toBe('.ts');
    });

    it('should handle .d.ts files', () => {
      expect(getFileExtension('types.d.ts')).toBe('.ts');
    });

    it('should return empty string for no extension', () => {
      expect(getFileExtension('Makefile')).toBe('');
    });
  });

  describe('getLanguageForFile', () => {
    it('should map .ts to typescript', () => {
      expect(getLanguageForFile('file.ts', ['typescript'])).toBe('typescript');
    });

    it('should map .py to python', () => {
      expect(getLanguageForFile('file.py', ['python'])).toBe('python');
    });

    it('should return null if language not detected', () => {
      expect(getLanguageForFile('file.go', ['javascript'])).toBe(null);
    });
  });

  describe('isSourceFile', () => {
    it('should return true for .ts files', () => {
      expect(isSourceFile('file.ts')).toBe(true);
    });

    it('should return true for .py files', () => {
      expect(isSourceFile('file.py')).toBe(true);
    });

    it('should return false for .json files', () => {
      expect(isSourceFile('file.json')).toBe(false);
    });

    it('should return false for .wasm files', () => {
      expect(isSourceFile('file.wasm')).toBe(false);
    });
  });

  // SubTask 6.1 continued: isTestFile
  describe('isTestFile', () => {
    it('should detect .test.ts files', () => {
      expect(isTestFile('src/app.test.ts')).toBe(true);
    });

    it('should detect .spec.ts files', () => {
      expect(isTestFile('src/app.spec.ts')).toBe(true);
    });

    it('should detect .test.js files', () => {
      expect(isTestFile('src/app.test.js')).toBe(true);
    });

    it('should detect _test.py files', () => {
      expect(isTestFile('tests/test_app.py')).toBe(true);
    });

    it('should detect _test.go files', () => {
      expect(isTestFile('handler_test.go')).toBe(true);
    });

    it('should detect files in __tests__ directory', () => {
      expect(isTestFile('src/__tests__/app.ts')).toBe(true);
    });

    it('should detect files in tests/ directory', () => {
      expect(isTestFile('src/tests/app.ts')).toBe(true);
    });

    it('should not detect regular source files', () => {
      expect(isTestFile('src/app.ts')).toBe(false);
    });

    it('should not detect regular Python files', () => {
      expect(isTestFile('src/app.py')).toBe(false);
    });
  });

  describe('isConfigFile', () => {
    it('should detect .json files', () => {
      expect(isConfigFile('config.json')).toBe(true);
    });

    it('should detect .yaml files', () => {
      expect(isConfigFile('config.yaml')).toBe(true);
    });

    it('should detect tsconfig.json', () => {
      expect(isConfigFile('tsconfig.json')).toBe(true);
    });

    it('should not detect .ts files', () => {
      expect(isConfigFile('app.ts')).toBe(false);
    });
  });
});
