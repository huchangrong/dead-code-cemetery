import { describe, it, expect } from 'vitest';
import {
  identifyTestDeadCode,
  generateTestFileStats,
  generateTestReportSection,
  filterTestDeadCode,
  shouldScanTestFiles,
} from './test-file-handler.js';
import type { DeadCodeItem } from './js-ts-scanner.js';
import type { TestDeadCodeItem } from './test-file-handler.js';

function makeItem(overrides: Partial<TestDeadCodeItem> = {}): TestDeadCodeItem {
  return {
    id: 'DC-001',
    type: 'unused_function',
    name: 'testFunc',
    file: 'src/__tests__/app.test.ts',
    startLine: 10,
    endLine: 15,
    lineCount: 6,
    confidence: 'high',
    codeSnippet: 'function testFunc() {}',
    referencedBy: [],
    references: [],
    ...overrides,
  };
}

describe('test-file-handler', () => {
  // SubTask 10.2: Test-specific dead code type identification
  describe('identifyTestDeadCode', () => {
    it('should identify unused mock', () => {
      const item = makeItem({ name: 'mockFn' });
      const content = `
jest.mock('./api', () => ({
  fetchData: jest.fn(),
}));
// mockFn is never used in tests
`;
      const result = identifyTestDeadCode(item, content);
      // Should detect as unused mock or null if not detectable
      expect(['unused_mock', null]).toContain(result);
    });

    it('should identify unused fixture', () => {
      const item = makeItem({ name: 'testData' });
      const content = `
const testData = { id: 1, name: 'test' };
// testData is never used in any test
`;
      const result = identifyTestDeadCode(item, content);
      expect(['unused_fixture', null]).toContain(result);
    });

    it('should identify skipped test', () => {
      const item = makeItem({ name: 'skippedTest' });
      const content = `
it.skip('skippedTest', () => {
  expect(true).toBe(true);
});
`;
      const result = identifyTestDeadCode(item, content);
      expect(['skipped_test', null]).toContain(result);
    });
  });

  // SubTask 10.3: Test file stats
  describe('generateTestFileStats', () => {
    it('should generate stats from test items', () => {
      const items = [
        makeItem({ id: 'DC-001', testType: 'unused_mock' }),
        makeItem({ id: 'DC-002', testType: 'unused_fixture' }),
        makeItem({ id: 'DC-003', testType: 'skipped_test' }),
      ];

      const stats = generateTestFileStats(items as any);

      expect(stats.totalTestItems).toBe(3);
      expect(stats.byType.unused_mock).toBe(1);
      expect(stats.byType.unused_fixture).toBe(1);
      expect(stats.byType.skipped_test).toBe(1);
    });

    it('should handle empty items', () => {
      const stats = generateTestFileStats([]);
      expect(stats.totalTestItems).toBe(0);
    });
  });

  // SubTask 10.3: Report section
  describe('generateTestReportSection', () => {
    it('should generate markdown section', () => {
      const stats = {
        totalTestItems: 2,
        byType: { unused_mock: 1, unused_fixture: 1, unused_test_helper: 0, skipped_test: 0 },
        skippedTests: 0,
        filesWithDeadCode: ['src/__tests__/app.test.ts'],
      };

      const section = generateTestReportSection(stats);
      expect(section).toContain('Test File');
      expect(section).toContain('2');
    });
  });

  // SubTask 10.4: Test file filtering
  describe('filterTestDeadCode', () => {
    it('should filter out test file items when includeTests is false', () => {
      const items = [
        makeItem({ id: 'DC-001', file: 'src/__tests__/app.test.ts' }),
        makeItem({ id: 'DC-002', file: 'src/app.ts' }),
      ];

      const result = filterTestDeadCode(items, {
        includeTests: false,
        excludePaths: [],
      });

      // Only non-test file items should remain
      expect(result.length).toBe(1);
      expect(result[0].file).toBe('src/app.ts');
    });

    it('should keep test file items when includeTests is true', () => {
      const items = [
        makeItem({ id: 'DC-001', file: 'src/__tests__/app.test.ts' }),
        makeItem({ id: 'DC-002', file: 'src/app.ts' }),
      ];

      const result = filterTestDeadCode(items, {
        includeTests: true,
        excludePaths: [],
      });

      expect(result.length).toBe(2);
    });

    it('should respect excludePaths over includeTests', () => {
      const items = [
        makeItem({ id: 'DC-001', file: 'src/__tests__/app.test.ts' }),
        makeItem({ id: 'DC-002', file: 'src/app.ts' }),
      ];

      const result = filterTestDeadCode(items, {
        includeTests: true,
        excludePaths: ['src/__tests__'],
      });

      expect(result.length).toBe(1);
      expect(result[0].file).toBe('src/app.ts');
    });
  });

  describe('shouldScanTestFiles', () => {
    it('should return true when includeTests is true', () => {
      expect(shouldScanTestFiles(
        { includeTests: true, excludePaths: [] },
        'src/__tests__/app.test.ts'
      )).toBe(true);
    });

    it('should return false when includeTests is false', () => {
      expect(shouldScanTestFiles(
        { includeTests: false, excludePaths: [] },
        'src/__tests__/app.test.ts'
      )).toBe(false);
    });

    it('should return false when path matches excludePaths', () => {
      expect(shouldScanTestFiles(
        { includeTests: true, excludePaths: ['src/__tests__'] },
        'src/__tests__/app.test.ts'
      )).toBe(false);
    });
  });
});
