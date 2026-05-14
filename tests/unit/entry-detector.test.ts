import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { detectEntryFiles, isEntryFile } from '../../src/analyzers/entry-detector.js';

const TEST_DIR = join(import.meta.dirname, '.test-tmp-entry');

function createTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
  mkdirSync(TEST_DIR, { recursive: true });
}

function cleanupTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

describe('entry-detector', () => {
  beforeEach(createTestDir);
  afterEach(cleanupTestDir);

  describe('detectEntryFiles', () => {
    it('should detect JS/TS entry from package.json main field', () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"main":"src/index.ts"}');
      mkdirSync(join(TEST_DIR, 'src'));
      writeFileSync(join(TEST_DIR, 'src', 'index.ts'), 'export default {}');

      const result = detectEntryFiles(TEST_DIR, ['typescript']);

      expect(result.files.length).toBeGreaterThan(0);
      expect(result.sources.some(s => s.includes('package.json main'))).toBe(true);
    });

    it('should detect JS/TS entry from package.json bin field', () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"bin":"src/cli.ts"}');
      mkdirSync(join(TEST_DIR, 'src'));
      writeFileSync(join(TEST_DIR, 'src', 'cli.ts'), '#!/usr/bin/env node');

      const result = detectEntryFiles(TEST_DIR, ['typescript']);

      expect(result.files.length).toBeGreaterThan(0);
      expect(result.sources.some(s => s.includes('package.json bin'))).toBe(true);
    });

    it('should detect convention-based entry files', () => {
      mkdirSync(join(TEST_DIR, 'src'));
      writeFileSync(join(TEST_DIR, 'src', 'index.ts'), 'export default {}');

      const result = detectEntryFiles(TEST_DIR, ['typescript']);

      expect(result.files.length).toBeGreaterThan(0);
      expect(result.sources.some(s => s.includes('convention'))).toBe(true);
    });

    it('should detect Python entry from convention', () => {
      writeFileSync(join(TEST_DIR, 'main.py'), 'print("hello")');

      const result = detectEntryFiles(TEST_DIR, ['python']);

      expect(result.files.length).toBeGreaterThan(0);
    });

    it('should detect Go entry from main.go', () => {
      writeFileSync(join(TEST_DIR, 'main.go'), 'package main');

      const result = detectEntryFiles(TEST_DIR, ['go']);

      expect(result.files.length).toBeGreaterThan(0);
      expect(result.sources.some(s => s.includes('main.go'))).toBe(true);
    });

    it('should detect Rust entry from src/main.rs', () => {
      mkdirSync(join(TEST_DIR, 'src'));
      writeFileSync(join(TEST_DIR, 'src', 'main.rs'), 'fn main() {}');

      const result = detectEntryFiles(TEST_DIR, ['rust']);

      expect(result.files.length).toBeGreaterThan(0);
    });

    it('should return empty for no matching files', () => {
      const result = detectEntryFiles(TEST_DIR, ['typescript']);
      expect(result.files).toHaveLength(0);
    });

    it('should deduplicate entry files', () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"main":"index.ts"}');
      writeFileSync(join(TEST_DIR, 'index.ts'), 'export default {}');

      const result = detectEntryFiles(TEST_DIR, ['typescript']);

      const uniqueFiles = new Set(result.files);
      expect(uniqueFiles.size).toBe(result.files.length);
    });
  });

  describe('isEntryFile', () => {
    it('should return true for a listed entry file', () => {
      expect(isEntryFile('/project/src/index.ts', ['/project/src/index.ts'])).toBe(true);
    });

    it('should return false for a non-entry file', () => {
      expect(isEntryFile('/project/src/utils.ts', ['/project/src/index.ts'])).toBe(false);
    });

    it('should handle empty entry files list', () => {
      expect(isEntryFile('/project/src/index.ts', [])).toBe(false);
    });
  });
});
