import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const TEST_DIR = join(import.meta.dirname, '.test-tmp-index');

function createTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
  mkdirSync(TEST_DIR, { recursive: true });
}

function cleanupTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

describe('index - parameter validation', () => {
  beforeEach(createTestDir);
  afterEach(cleanupTestDir);

  // SubTask 6.27: Parameter validation
  describe('projectPath validation', () => {
    it('should reject non-existent path', async () => {
      const nonExistent = join(TEST_DIR, 'does-not-exist');

      // Mock process.exit to prevent actual exit
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
      const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

      try {
        // Import fresh module to trigger validation
        const { run } = await import('./index.js?test=' + Date.now());
        await run({ projectPath: nonExistent });
      } catch {
        // Expected
      }

      expect(exitSpy).toHaveBeenCalledWith(1);
      exitSpy.mockRestore();
      stderrSpy.mockRestore();
    });
  });

  describe('successful run', () => {
    it('should complete scan on valid empty project', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');

      // We need to import the module without triggering main()
      // Since main() runs at module load, we mock process.argv
      const originalArgv = process.argv;
      process.argv = ['node', 'index.ts', TEST_DIR];

      const { run } = await import('./index.js');

      const report = await run({
        projectPath: TEST_DIR,
      });

      expect(report).toBeDefined();
      expect(report.skill).toBe('dead-code-cemetery');
      expect(report.version).toBe('1.0.0');
      expect(report.status).toBeDefined();
      expect(Array.isArray(report.phases)).toBe(true);

      process.argv = originalArgv;
    });

    it('should complete scan with dead code found', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'));
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function unused() { return 1; }
export function used() { return 2; }
console.log(used());
`);

      const originalArgv = process.argv;
      process.argv = ['node', 'index.ts', TEST_DIR];

      const { run } = await import('./index.js');

      const report = await run({
        projectPath: TEST_DIR,
      });

      expect(report).toBeDefined();
      expect(report.phases.length).toBeGreaterThan(0);

      process.argv = originalArgv;
    });

    it('should handle excludeExports option', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'));
      writeFileSync(join(TEST_DIR, 'src', 'lib.ts'), 'export function libFunc() { return 1; }');

      const originalArgv = process.argv;
      process.argv = ['node', 'index.ts', TEST_DIR];

      const { run } = await import('./index.js');

      const report = await run({
        projectPath: TEST_DIR,
        excludeExports: true,
      });

      expect(report).toBeDefined();

      process.argv = originalArgv;
    });

    it('should include warnings for skipped files', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');

      const originalArgv = process.argv;
      process.argv = ['node', 'index.ts', TEST_DIR];

      const { run } = await import('./index.js');

      const report = await run({
        projectPath: TEST_DIR,
      });

      expect(Array.isArray(report.warnings)).toBe(true);
      expect(Array.isArray(report.errors)).toBe(true);

      process.argv = originalArgv;
    });

    it('should produce correct report structure', async () => {
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');

      const originalArgv = process.argv;
      process.argv = ['node', 'index.ts', TEST_DIR];

      const { run } = await import('./index.js');

      const report = await run({
        projectPath: TEST_DIR,
      });

      expect(report.skill).toBe('dead-code-cemetery');
      expect(report.version).toBe('1.0.0');
      expect(['success', 'partial', 'failed']).toContain(report.status);
      expect(report.params).toBeDefined();
      expect(report.params.projectPath).toBe(TEST_DIR);
      expect(Array.isArray(report.phases)).toBe(true);
      expect(typeof report.output).toBe('string');

      process.argv = originalArgv;
    });
  });
});
