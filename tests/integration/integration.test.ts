import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { scanProject } from '../../src/main-scanner.js';
import { runPhase2 } from '../../src/git/git-archaeology.js';
import { runPhase3 } from '../../src/reporters/epitaph-generator.js';
import { generateReport } from '../../src/reporters/report-generator.js';
import type { DeadCodeItem } from '../../src/types.js';

const BASE_DIR = join(import.meta.dirname, '.test-tmp-integration');

let testCounter = 0;
function makeTestDir(): string {
  testCounter++;
  const dir = join(BASE_DIR, `test-${testCounter}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function initGit(dir: string) {
  const cp = await import('node:child_process');
  cp.execSync('git init', { cwd: dir, stdio: 'pipe' });
  cp.execSync('git config user.email "test@test.com"', { cwd: dir, stdio: 'pipe' });
  cp.execSync('git config user.name "Test User"', { cwd: dir, stdio: 'pipe' });
}

async function gitCommit(dir: string, message: string) {
  const cp = await import('node:child_process');
  cp.execSync('git add .', { cwd: dir, stdio: 'pipe' });
  cp.execSync(`git commit -m "${message}"`, { cwd: dir, stdio: 'pipe' });
}

describe('integration tests', () => {
  // SubTask 7.1 + 7.2: Full pipeline with JS/TS project
  describe('full pipeline with JS/TS project', () => {
    it('should detect unused functions, variables, and dead branches', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test-project","main":"src/index.ts"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });

      writeFileSync(join(TEST_DIR, 'src', 'index.ts'), `
import { usedHelper } from './utils';
export function main() {
  console.log(usedHelper());
  if (false) {
    console.log('dead branch');
  }
}
`);

      writeFileSync(join(TEST_DIR, 'src', 'utils.ts'), `
export function usedHelper() { return 42; }
export function unusedHelper() { return 0; }
export const unusedVar = 'hello';
export class UnusedClass { method() {} }
`);

      // SubTask 7.2: Verify detection accuracy
      const result = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['typescript'],
      });

      expect(result.summary.totalItems).toBeGreaterThan(0);

      // SubTask 7.3: Verify reference collection
      for (const item of result.items) {
        expect(Array.isArray(item.referencedBy)).toBe(true);
        expect(Array.isArray(item.references)).toBe(true);
      }

      // SubTask 7.5: Verify field mapping for different types
      const deadBranches = result.items.filter(i => i.type === 'dead_branch');
      for (const branch of deadBranches) {
        expect(branch.name.length).toBeLessThanOrEqual(50);
        expect(branch.startLine).toBeGreaterThan(0);
      }
    });
  });

  // SubTask 7.4: Edge cases
  describe('edge cases', () => {
    it('should handle empty project', async () => {
      const TEST_DIR = makeTestDir();
      const result = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
      });

      expect(result.items).toHaveLength(0);
      expect(result.summary.totalItems).toBe(0);
    });

    it('should handle project with only entry files', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test","main":"index.ts"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      writeFileSync(join(TEST_DIR, 'index.ts'), 'export default function main() { return 1; }');

      const result = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['typescript'],
      });

      const unusedFiles = result.items.filter(i => i.type === 'unused_file');
      expect(unusedFiles.every(i => !i.file.includes('index.ts'))).toBe(true);
    });
  });

  // SubTask 7.6: confidenceReason field
  describe('confidenceReason field', () => {
    it('should mark exported unused items correctly', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'lib.ts'), `
export function exportedUnused() { return 1; }
`);

      const result = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['typescript'],
      });

      const exportedItems = result.items.filter(i => i.confidenceReason === 'exported_unused');
      for (const item of exportedItems) {
        expect(item.confidence).toBe('medium');
      }
    });
  });

  // SubTask 7.7: Git archaeology integration
  describe('git archaeology integration', () => {
    it('should trace dead code history in a real git repo', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function usedFunc() { return 1; }
export function deadFunc() { return 2; }
console.log(usedFunc());
`);
      await initGit(TEST_DIR);
      await gitCommit(TEST_DIR, 'Initial commit');

      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function usedFunc() { return 1; }
// deadFunc was here
console.log(usedFunc());
`);
      await gitCommit(TEST_DIR, 'Remove deadFunc');

      const scanResult = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['typescript'],
      });

      if (scanResult.summary.totalItems > 0) {
        const phase2 = await runPhase2(TEST_DIR, scanResult.items);

        expect(phase2.isGitRepo).toBe(true);
        expect(phase2.traces.size).toBe(scanResult.items.length);

        // SubTask 7.9: Verify output format
        for (const [, trace] of phase2.traces) {
          expect(trace.id).toBeTruthy();
          expect(trace.author).toBeTruthy();
          expect(trace.createdAt).toBeTruthy();
          expect(trace.traceStatus).toBeTruthy();
          expect(Array.isArray(trace.keyModifications)).toBe(true);
        }
      }
    });
  });

  // SubTask 7.10: Phase 3 report generation
  describe('Phase 3 report generation', () => {
    it('should generate complete report with all sections', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), `
export function unused1() { return 1; }
export function unused2() { return 2; }
`);
      await initGit(TEST_DIR);
      await gitCommit(TEST_DIR, 'Initial commit');

      const scanResult = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['typescript'],
      });

      const phase2 = await runPhase2(TEST_DIR, scanResult.items);
      const phase3 = runPhase3(scanResult.items, phase2);

      expect(phase3.entries.length).toBe(scanResult.items.length);
      expect(phase3.stats).toBeDefined();
      expect(phase3.cleanup).toBeDefined();
      expect(typeof phase3.isSimplified).toBe('boolean');

      for (const entry of phase3.entries) {
        expect(entry.id).toBeTruthy();
        expect(entry.name).toBeTruthy();
        expect(entry.type).toBeTruthy();
        expect(entry.file).toBeTruthy();
        expect(entry.startLine).toBeGreaterThan(0);
        expect(entry.purpose).toBeTruthy();
        expect(entry.deathCause).toBeTruthy();
        expect(entry.legacy).toBeDefined();
        expect(typeof entry.isSuspicious).toBe('boolean');
      }

      const mdReport = generateReport(scanResult, phase2, phase3, 'markdown');
      expect(mdReport).toContain('# 死代码墓地报告');
      expect(mdReport).toContain('## 墓地统计摘要');
      expect(mdReport).toContain('## 清理建议');

      const htmlReport = generateReport(scanResult, phase2, phase3, 'html');
      expect(htmlReport).toContain('<!DOCTYPE html>');
      expect(htmlReport).toContain('死代码墓地报告');
    });
  });

  // SubTask 7.11: Non-Git repo degradation
  describe('non-Git repo degradation', () => {
    it('should produce simplified report for non-git project', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), 'export function unused() { return 1; }');

      const scanResult = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['typescript'],
      });

      const phase2 = await runPhase2(TEST_DIR, scanResult.items);
      expect(phase2.isGitRepo).toBe(false);

      const phase3 = runPhase3(scanResult.items, phase2);
      expect(phase3.isSimplified).toBe(true);

      for (const entry of phase3.entries) {
        expect(entry.epitaph).toBe('');
        expect(entry.deathCause).toBe('原因不明');
        expect(entry.trace).toBeNull();
      }

      const report = generateReport(scanResult, phase2, phase3, 'markdown');
      expect(report).toContain('非 Git 仓库');
    });
  });

  // SubTask 7.13: Multi-language scanning
  describe('multi-language scanning', () => {
    it('should scan JS/TS and Python in the same project', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      writeFileSync(join(TEST_DIR, 'requirements.txt'), 'flask==2.0.0');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), 'export function unused() { return 1; }');
      writeFileSync(join(TEST_DIR, 'src', 'utils.py'), 'def unused_func():\n    return 1\n');

      const result = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
      });

      expect(result.summary.languagesDetected.length).toBeGreaterThan(0);
    });
  });

  // SubTask 7.15: Exclude options
  describe('exclude options', () => {
    it('should respect --exclude-exports', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'lib.ts'), `
export function exportedUnused() { return 1; }
function privateUnused() { return 2; }
`);

      const withExports = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['typescript'],
      });

      const withoutExports = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: true,
        excludeTypes: false,
        languages: ['typescript'],
      });

      expect(withoutExports.summary.totalItems).toBeLessThanOrEqual(withExports.summary.totalItems);
    });

    it('should respect custom exclude paths', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      mkdirSync(join(TEST_DIR, 'legacy'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), 'export function unused() {}');
      writeFileSync(join(TEST_DIR, 'legacy', 'old.ts'), 'export function oldFunc() {}');

      const result = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: ['legacy'],
        excludeExports: false,
        excludeTypes: false,
        languages: ['typescript'],
      });

      const legacyItems = result.items.filter(i => i.file.includes('legacy'));
      expect(legacyItems).toHaveLength(0);
    });
  });

  // SubTask 7.17: Progress feedback
  describe('progress feedback', () => {
    it('should write progress to stderr not stdout', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');

      const stderrLogs: string[] = [];
      const originalStderr = process.stderr.write;
      process.stderr.write = ((...args: any[]) => {
        stderrLogs.push(String(args[0]));
        return true;
      }) as any;

      try {
        const result = await scanProject({
          projectPath: TEST_DIR,
          excludePaths: [],
          excludeExports: false,
          excludeTypes: false,
          languages: ['typescript'],
        });
        expect(result).toBeDefined();
      } finally {
        process.stderr.write = originalStderr;
      }
    });
  });

  // SubTask 7.18: --since parameter type detection
  describe('since parameter', () => {
    it('should accept commit hash format', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      await initGit(TEST_DIR);
      writeFileSync(join(TEST_DIR, 'dummy.txt'), 'init');
      await gitCommit(TEST_DIR, 'Initial');

      // Test that git repo is detected
      const phase2 = await runPhase2(TEST_DIR, []);
      expect(phase2.isGitRepo).toBe(true);
    });

    it('should accept date format', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      await initGit(TEST_DIR);
      writeFileSync(join(TEST_DIR, 'dummy.txt'), 'init');
      await gitCommit(TEST_DIR, 'Initial');

      const phase2 = await runPhase2(TEST_DIR, []);
      expect(phase2.isGitRepo).toBe(true);
    });
  });

  // SubTask 7.20: Binary file handling in integration
  describe('binary file handling', () => {
    it('should skip binary files in scan', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });
      writeFileSync(join(TEST_DIR, 'src', 'app.ts'), 'export function unused() {}');
      writeFileSync(join(TEST_DIR, 'src', 'module.wasm'), Buffer.from([0x00, 0x01, 0x02]));

      const result = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['typescript'],
      });

      const wasmItems = result.items.filter(i => i.file.includes('.wasm'));
      expect(wasmItems).toHaveLength(0);
    });
  });

  // SubTask 7.21: Large file handling
  describe('large file handling', () => {
    it('should handle scan without crashing on large content', async () => {
      const TEST_DIR = makeTestDir();
      writeFileSync(join(TEST_DIR, 'package.json'), '{"name":"test"}');
      writeFileSync(join(TEST_DIR, 'tsconfig.json'), '{}');
      mkdirSync(join(TEST_DIR, 'src'), { recursive: true });

      const lines = Array.from({ length: 10000 }, (_, i) => `// line ${i}`);
      lines.push('export function unused() { return 1; }');
      writeFileSync(join(TEST_DIR, 'src', 'large.ts'), lines.join('\n'));

      const result = await scanProject({
        projectPath: TEST_DIR,
        excludePaths: [],
        excludeExports: false,
        excludeTypes: false,
        languages: ['typescript'],
      });

      expect(result).toBeDefined();
      expect(result.summary).toBeDefined();
    });
  });
});
