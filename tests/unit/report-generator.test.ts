import { describe, it, expect } from 'vitest';
import { generateReport, generateMarkdownReport, generateHtmlReport } from '../../src/reporters/report-generator.js';
import type { ScanResult } from '../../src/main-scanner.js';
import type { Phase2Result, GitTraceItem } from '../../src/git/git-archaeology.js';
import type { Phase3Result, EpitaphEntry } from '../../src/reporters/epitaph-generator.js';

function makeScanResult(overrides: Partial<ScanResult> = {}): ScanResult {
  return {
    items: [],
    summary: {
      totalItems: 0,
      unusedFunctions: 0,
      unusedVariables: 0,
      unusedFiles: 0,
      deadBranches: 0,
      deprecatedConfigs: 0,
      filesScanned: 0,
      languagesDetected: ['typescript'],
      errors: [],
    },
    errors: [],
    skippedFiles: [],
    warnings: [],
    ...overrides,
  };
}

function makePhase2(overrides: Partial<Phase2Result> = {}): Phase2Result {
  return {
    traces: new Map(),
    warnings: [],
    errors: [],
    isGitRepo: true,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<EpitaphEntry> = {}): EpitaphEntry {
  return {
    id: 'DC-001',
    name: 'testFunc',
    type: 'unused_function',
    file: 'src/app.ts',
    startLine: 10,
    endLine: 20,
    lineCount: 11,
    confidence: 'high',
    codeSnippet: 'function testFunc() { return 42; }',
    purpose: '未使用函数「testFunc」',
    deathCause: '主动移除',
    epitaph: '安息吧testFunc，你的使命已被判定终结。',
    legacy: {
      requires联动: [],
      canDeleteTogether: [],
      safeToDelete: true,
      description: '无引用关系，可安全删除',
    },
    isSuspicious: false,
    trace: null,
    ...overrides,
  };
}

function makePhase3(overrides: Partial<Phase3Result> = {}): Phase3Result {
  return {
    entries: [],
    cleanup: { safe: [], review: [], cautious: [] },
    stats: {
      totalItems: 0,
      byConfidence: { high: 0, medium: 0, mediumReasons: {} },
      totalLines: 0,
      longestLived: null,
      shortestLived: null,
      topMasons: [],
      typeDistribution: {},
      priorityCleanup: [],
    },
    isSimplified: false,
    warnings: [],
    ...overrides,
  };
}

describe('report-generator', () => {
  // SubTask 5.1: Markdown report
  describe('generateMarkdownReport', () => {
    it('should generate markdown report with basic structure', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({
        entries: [makeEntry()],
        stats: {
          totalItems: 1,
          byConfidence: { high: 1, medium: 0, mediumReasons: {} },
          totalLines: 11,
          longestLived: null,
          shortestLived: null,
          topMasons: [],
          typeDistribution: { unused_function: 1 },
          priorityCleanup: [{ id: 'DC-001', name: 'testFunc', file: 'src/app.ts', lineCount: 11 }],
        },
      });

      const report = generateMarkdownReport(result, phase2, phase3);

      expect(report).toContain('# 死代码墓地报告');
      expect(report).toContain('## 墓地统计摘要');
      expect(report).toContain('## 墓地清单');
      expect(report).toContain('## 清理建议');
      expect(report).toContain('testFunc');
    });

    it('should include epitaph text', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({ entries: [makeEntry()] });

      const report = generateMarkdownReport(result, phase2, phase3);

      expect(report).toContain('🪦');
      expect(report).toContain('安息吧');
    });

    it('should include cleanup recommendations', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({
        cleanup: {
          safe: [{ id: 'DC-001', name: 'testFunc', file: 'src/app.ts', lineCount: 11 }],
          review: [],
          cautious: [],
        },
      });

      const report = generateMarkdownReport(result, phase2, phase3);

      expect(report).toContain('🟢 可安全删除');
    });

    it('should include warnings', () => {
      const result = makeScanResult({ summary: { ...makeScanResult().summary, errors: ['Test warning'] } });
      const phase2 = makePhase2();
      const phase3 = makePhase3();

      const report = generateMarkdownReport(result, phase2, phase3);

      expect(report).toContain('## 警告');
      expect(report).toContain('Test warning');
    });

    it('should include non-git notice', () => {
      const result = makeScanResult();
      const phase2 = makePhase2({ isGitRepo: false });
      const phase3 = makePhase3({ isSimplified: true });

      const report = generateMarkdownReport(result, phase2, phase3);

      expect(report).toContain('非 Git 仓库');
    });

    it('should include confidence reason for medium items', () => {
      const entry = makeEntry({
        confidence: 'medium',
        confidenceReason: 'exported_unused',
      });
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({ entries: [entry] });

      const report = generateMarkdownReport(result, phase2, phase3);

      expect(report).toContain('导出但未使用');
    });

    it('should include suspicious warning', () => {
      const entry = makeEntry({
        isSuspicious: true,
        suspiciousWarning: '⚠️ 此墓可能为空棺',
      });
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({ entries: [entry] });

      const report = generateMarkdownReport(result, phase2, phase3);

      expect(report).toContain('⚠️');
    });
  });

  // SubTask 5.2: HTML report
  describe('generateHtmlReport', () => {
    it('should generate valid HTML', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({ entries: [makeEntry()] });

      const report = generateHtmlReport(result, phase2, phase3);

      expect(report).toContain('<!DOCTYPE html>');
      expect(report).toContain('<html');
      expect(report).toContain('</html>');
      expect(report).toContain('死代码墓地报告');
    });

    it('should include SVG charts for stats', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({
        entries: [makeEntry()],
        stats: {
          totalItems: 1,
          byConfidence: { high: 1, medium: 0, mediumReasons: {} },
          totalLines: 11,
          longestLived: null,
          shortestLived: null,
          topMasons: [],
          typeDistribution: { unused_function: 1 },
          priorityCleanup: [],
        },
      });

      const report = generateHtmlReport(result, phase2, phase3);

      expect(report).toContain('<svg');
      expect(report).toContain('死代码类型分布');
    });

    it('should include tombstone cards', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({ entries: [makeEntry()] });

      const report = generateHtmlReport(result, phase2, phase3);

      expect(report).toContain('class="tombstone"');
      expect(report).toContain('testFunc');
    });

    it('should show placeholder for non-git repos', () => {
      const result = makeScanResult();
      const phase2 = makePhase2({ isGitRepo: false });
      const phase3 = makePhase3({ isSimplified: true, entries: [makeEntry()] });

      const report = generateHtmlReport(result, phase2, phase3);

      expect(report).toContain('非 Git 仓库');
    });

    it('should include cleanup lists', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({
        entries: [makeEntry()],
        cleanup: {
          safe: [{ id: 'DC-001', name: 'testFunc', file: 'src/app.ts', lineCount: 11 }],
          review: [],
          cautious: [],
        },
      });

      const report = generateHtmlReport(result, phase2, phase3);

      expect(report).toContain('可安全删除');
    });

    it('should handle empty entries', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({ entries: [] });

      const report = generateHtmlReport(result, phase2, phase3);

      expect(report).toContain('未发现死代码');
    });
  });

  // SubTask 5.3: Chart generation
  describe('chart generation', () => {
    it('should generate pie chart with data', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({
        entries: [makeEntry()],
        stats: {
          totalItems: 3,
          byConfidence: { high: 3, medium: 0, mediumReasons: {} },
          totalLines: 30,
          longestLived: null,
          shortestLived: null,
          topMasons: [],
          typeDistribution: { unused_function: 2, unused_variable: 1 },
          priorityCleanup: [],
        },
      });

      const report = generateHtmlReport(result, phase2, phase3);

      expect(report).toContain('<svg');
      expect(report).toContain('未使用函数');
    });

    it('should show placeholder for empty pie chart', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3({
        stats: {
          totalItems: 0,
          byConfidence: { high: 0, medium: 0, mediumReasons: {} },
          totalLines: 0,
          longestLived: null,
          shortestLived: null,
          topMasons: [],
          typeDistribution: {},
          priorityCleanup: [],
        },
      });

      const report = generateHtmlReport(result, phase2, phase3);

      expect(report).toContain('未发现死代码');
    });
  });

  // Main entry point
  describe('generateReport', () => {
    it('should generate markdown by default', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3();

      const report = generateReport(result, phase2, phase3, 'markdown');

      expect(report).toContain('# 死代码墓地报告');
    });

    it('should generate html when specified', () => {
      const result = makeScanResult();
      const phase2 = makePhase2();
      const phase3 = makePhase3();

      const report = generateReport(result, phase2, phase3, 'html');

      expect(report).toContain('<!DOCTYPE html>');
    });
  });
});
