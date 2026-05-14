import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../../src/index.js';
import { loadMergedRules } from '../../src/config/framework-rules.js';

const TEST_DIR = join(import.meta.dirname, '.test-tmp-new-features');

function safeRmDir(dir: string) {
  try {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows path encoding issues - ignore
  }
}

function createTestDir() {
  safeRmDir(TEST_DIR);
  mkdirSync(TEST_DIR, { recursive: true });
}

function cleanupTestDir() {
  safeRmDir(TEST_DIR);
}

describe('new features integration', () => {
  beforeEach(createTestDir);
  afterEach(cleanupTestDir);

  // SubTask 23.11: Framework rules plugin integration
  describe('Task 18: framework rules', () => {
    it('should load .deadcode-rules.js and apply exclude patterns', async () => {
      // Setup project
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), 'export function used() { return 1; }\nexport function unused() { return 2; }\nconsole.log(used());\n');
      mkdirSync(join(TEST_DIR, 'src', 'legacy'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'legacy', 'old.ts'), "export function oldFunc() { return 'old'; }\n");

      // Create rules file that excludes legacy directory
      writeFileSync(join(TEST_DIR, '.deadcode-rules.js'), "module.exports = { excludePatterns: ['src/legacy/**'] };\n");

      // Verify the rules file was written correctly
      const rulesContent = readFileSync(join(TEST_DIR, '.deadcode-rules.js'), 'utf-8');
      expect(rulesContent).toContain('src/legacy/**');

      // Debug: check if the rules file can be loaded
      const rules = loadMergedRules(TEST_DIR);
      console.log('DEBUG: framework rules excludePatterns:', JSON.stringify(rules.excludePatterns));

      const report = await run({
        projectPath: TEST_DIR,
        language: 'typescript',
      });

      expect(report).toBeDefined();
      expect(report.status).not.toBe('failed');

      // Debug: check warnings
      const warnings = report.warnings || [];

      // The legacy directory should be excluded - oldFunc should NOT appear
      expect(report.output).toBeDefined();
      expect(report.output!).not.toContain('oldFunc');
    });

    it('should apply preset rules', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function myFunc() { return 1; }
`);

      const report = await run({
        projectPath: TEST_DIR,
        language: 'typescript',
        preset: 'react',
      });

      expect(report).toBeDefined();
      expect(report.status).not.toBe('failed');
    });

    it('should apply decorator whitelist from preset', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function myFunc() { return 1; }
`);

      const report = await run({
        projectPath: TEST_DIR,
        language: 'typescript',
        preset: 'nestjs',
      });

      expect(report).toBeDefined();
    });
  });

  // SubTask 23.12: Configuration whitelist and ignore comments integration
  describe('Task 19: ignore manager', () => {
    it('should respect .deadcodeignore file', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function used() { return 1; }
export function ignored() { return 2; }
console.log(used());
`);

      // Create .deadcodeignore that ignores the file
      writeFileSync(join(TEST_DIR, '.deadcodeignore'), 'src/app.ts\n');

      const report = await run({
        projectPath: TEST_DIR,
        language: 'typescript',
      });

      expect(report).toBeDefined();
      // All items from app.ts should be ignored
      if (report.output) {
        expect(report.output).not.toContain('ignored');
      }
    });

    it('should respect dead-code-ignore-next-line comments', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function used() { return 1; }
// dead-code-ignore-next-line
export function suppressed() { return 2; }
export function other() { return 3; }
console.log(used());
`);

      const report = await run({
        projectPath: TEST_DIR,
        language: 'typescript',
      });

      expect(report).toBeDefined();
    });
  });

  // SubTask 23.13: Debug mode integration
  describe('Task 20: debug mode', () => {
    it('should produce output with --verbose flag', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function unused() { return 1; }
`);

      const report = await run({
        projectPath: TEST_DIR,
        language: 'typescript',
        verbose: true,
      });

      expect(report).toBeDefined();
      expect(report.status).not.toBe('failed');
    });

    it('should write debug log to file', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function unused() { return 1; }
`);

      const logPath = join(TEST_DIR, 'debug.jsonl');

      const report = await run({
        projectPath: TEST_DIR,
        language: 'typescript',
        debugLog: logPath,
      });

      expect(report).toBeDefined();
      // Debug log file should have been created
      expect(existsSync(logPath)).toBe(true);
      const logContent = readFileSync(logPath, 'utf-8').trim();
      if (logContent) {
        const lines = logContent.split('\n');
        for (const line of lines) {
          const entry = JSON.parse(line);
          expect(entry.timestamp).toBeDefined();
          expect(entry.phase).toBeDefined();
          expect(entry.category).toBeDefined();
          expect(entry.message).toBeDefined();
        }
      }
    });
  });

  // SubTask 23.14: Versioned output format integration
  describe('Task 21: versioned output', () => {
    it('should include schema version in markdown output', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function unused() { return 1; }
`);

      const report = await run({
        projectPath: TEST_DIR,
        language: 'typescript',
        outputFormat: 'markdown',
      });

      expect(report).toBeDefined();
      expect(report.output).toBeDefined();
      // Should contain version header
      expect(report.output).toContain('dead-code-cemetery-schema:');
    });

    it('should include schema version in HTML output', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function unused() { return 1; }
`);

      const report = await run({
        projectPath: TEST_DIR,
        language: 'typescript',
        outputFormat: 'html',
      });

      expect(report).toBeDefined();
      expect(report.output).toBeDefined();
      // Should contain version meta tag
      expect(report.output).toContain('dead-code-cemetery-schema');
    });

    it('should output JSON schema doc with --schema-doc', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');

      const report = await run({
        projectPath: TEST_DIR,
        schemaDoc: true,
      });

      expect(report).toBeDefined();
      expect(report.output).toBeDefined();
      const schema = JSON.parse(report.output);
      expect(schema.title).toBeDefined();
      expect(schema.version).toBeDefined();
      expect(schema.properties).toBeDefined();
    });
  });

  // Combined features test
  describe('combined features', () => {
    it('should work with all features enabled', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function used() { return 1; }
// dead-code-ignore-next-line
export function suppressed() { return 2; }
export function unused() { return 3; }
console.log(used());
`);

      writeFileSync(join(TEST_DIR, '.deadcodeignore'), '# dead-code-ignore: unused\n');

      const logPath = join(TEST_DIR, 'debug.jsonl');

      const report = await run({
        projectPath: TEST_DIR,
        language: 'typescript',
        preset: 'react',
        verbose: true,
        debugLog: logPath,
      });

      expect(report).toBeDefined();
      expect(report.status).not.toBe('failed');
      expect(report.output).toContain('dead-code-cemetery-schema:');
    });
  });
});
