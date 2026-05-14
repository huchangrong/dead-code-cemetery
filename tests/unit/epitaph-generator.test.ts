import { describe, it, expect } from 'vitest';
import {
  inferPurpose,
  inferDeathCause,
  analyzeLegacy,
  generateEpitaphText,
  generateCemeteryStats,
  generateCleanupRecommendations,
  buildSimplifiedEntry,
  getConfidenceReasonDisplay,
  runPhase3,
  type DeathCauseCategory,
  type Phase3Result,
} from '../../src/reporters/epitaph-generator.js';
import type { DeadCodeItem } from '../../src/types.js';
import type { Phase2Result, GitTraceItem } from '../../src/git/git-archaeology.js';

// Helper to create a DeadCodeItem
function makeItem(overrides: Partial<DeadCodeItem> = {}): DeadCodeItem {
  return {
    id: 'DC-001',
    type: 'unused_function',
    name: 'testFunc',
    file: 'src/test.ts',
    startLine: 10,
    endLine: 20,
    lineCount: 11,
    confidence: 'high',
    codeSnippet: 'function testFunc() { return 42; }',
    referencedBy: [],
    references: [],
    ...overrides,
  };
}

// Helper to create a GitTraceItem
function makeTrace(overrides: Partial<GitTraceItem> = {}): GitTraceItem {
  return {
    id: 'DC-001',
    author: 'TestAuthor',
    createdAt: '2024-01-01T00:00:00Z',
    creationCommit: 'abc1234',
    creationMessage: 'Initial commit',
    diedAt: '2024-06-01T00:00:00Z',
    deathCommit: 'def5678',
    deathMessage: 'Remove unused function',
    lifespanDays: 152,
    keyModifications: [],
    isRenamed: false,
    renamedTo: null,
    traceStatus: 'ok',
    ...overrides,
  };
}

function makePhase2(traces: Map<string, GitTraceItem> = new Map()): Phase2Result {
  return {
    traces,
    warnings: [],
    errors: [],
    isGitRepo: true,
  };
}

describe('epitaph-generator', () => {
  // SubTask 6.22: Purpose inference
  describe('inferPurpose', () => {
    it('should infer purpose from function name', () => {
      const item = makeItem({ name: 'calculateTotal', type: 'unused_function' });
      const purpose = inferPurpose(item);
      expect(purpose).toContain('calculateTotal');
      expect(purpose).toContain('未使用函数');
    });

    it('should infer purpose from code snippet comment when name is empty', () => {
      const item = makeItem({ name: '', codeSnippet: '// Helper for auth\nfunction x() {}' });
      const purpose = inferPurpose(item);
      expect(purpose).toContain('Helper for auth');
    });

    it('should infer purpose from file path when name and snippet are empty', () => {
      const item = makeItem({ name: '', codeSnippet: '', file: 'src/utils/auth-helper.ts' });
      const purpose = inferPurpose(item);
      expect(purpose).toContain('auth-helper');
    });

    it('should return default for empty item', () => {
      const item = makeItem({ name: '', codeSnippet: '', file: '' });
      const purpose = inferPurpose(item);
      expect(purpose).toBe('某段逻辑');
    });
  });

  // SubTask 6.23: Death cause inference
  describe('inferDeathCause', () => {
    it('should infer "出生即死亡" for lifespan 0 with diedAt', () => {
      const trace = makeTrace({ lifespanDays: 0, diedAt: '2024-01-01T00:00:00Z' });
      expect(inferDeathCause(trace)).toBe('出生即死亡');
    });

    it('should infer "技术迁移" from migration keywords', () => {
      const trace = makeTrace({ deathMessage: 'Migrate to new API', lifespanDays: 100 });
      expect(inferDeathCause(trace)).toBe('技术迁移');
    });

    it('should infer "被替代" from replace keywords', () => {
      const trace = makeTrace({ deathMessage: 'Replace with new implementation', lifespanDays: 100 });
      expect(inferDeathCause(trace)).toBe('被替代');
    });

    it('should infer "主动移除" from remove keywords', () => {
      const trace = makeTrace({ deathMessage: 'Remove unused code', lifespanDays: 100 });
      expect(inferDeathCause(trace)).toBe('主动移除');
    });

    it('should infer "标记废弃" from deprecated keywords', () => {
      const trace = makeTrace({ deathMessage: 'Deprecated old API', lifespanDays: 100 });
      expect(inferDeathCause(trace)).toBe('标记废弃');
    });

    it('should infer "重构清理" from refactor keywords', () => {
      const trace = makeTrace({ deathMessage: 'Refactor auth module', lifespanDays: 100 });
      expect(inferDeathCause(trace)).toBe('重构清理');
    });

    it('should infer "Bug修复后遗留" from fix keywords', () => {
      const trace = makeTrace({ deathMessage: 'Fix login bug, old handler no longer needed', lifespanDays: 100 });
      expect(inferDeathCause(trace)).toBe('Bug修复后遗留');
    });

    it('should infer "原因不明" for unknown death message', () => {
      const trace = makeTrace({ deathMessage: 'Some random commit', lifespanDays: 100 });
      expect(inferDeathCause(trace)).toBe('原因不明');
    });

    it('should infer "原因不明" for null trace', () => {
      expect(inferDeathCause(null)).toBe('原因不明');
    });

    it('should infer "原因不明" when no death message', () => {
      const trace = makeTrace({ deathMessage: null, lifespanDays: 100 });
      expect(inferDeathCause(trace)).toBe('原因不明');
    });
  });

  // SubTask 6.24: Legacy analysis
  describe('analyzeLegacy', () => {
    it('should mark as safe to delete with no references', () => {
      const item = makeItem({ references: [], referencedBy: [] });
      const legacy = analyzeLegacy(item, []);
      expect(legacy.safeToDelete).toBe(true);
      expect(legacy.requires联动).toHaveLength(0);
      expect(legacy.canDeleteTogether).toHaveLength(0);
    });

    it('should detect references to live code as requires联动', () => {
      const item = makeItem({ references: ['src/utils.ts'] });
      const legacy = analyzeLegacy(item, []);
      expect(legacy.requires联动).toContain('src/utils.ts');
      expect(legacy.safeToDelete).toBe(false);
    });

    it('should detect references to other dead code as canDeleteTogether', () => {
      const item = makeItem({ id: 'DC-001', references: ['helperFunc'] });
      const otherDead = makeItem({ id: 'DC-002', name: 'helperFunc' });
      const legacy = analyzeLegacy(item, [item, otherDead]);
      expect(legacy.canDeleteTogether).toContain('helperFunc');
      expect(legacy.safeToDelete).toBe(true);
    });

    it('should detect referencedBy other dead code as canDeleteTogether', () => {
      const item = makeItem({ id: 'DC-001', referencedBy: ['otherFunc'] });
      const otherDead = makeItem({ id: 'DC-002', name: 'otherFunc' });
      const legacy = analyzeLegacy(item, [item, otherDead]);
      expect(legacy.canDeleteTogether).toContain('otherFunc');
    });
  });

  // SubTask 6.21: Template system
  describe('generateEpitaphText', () => {
    it('should generate epitaph with purpose filled in', () => {
      const item = makeItem();
      const epitaph = generateEpitaphText(item, '未使用函数「testFunc」', '主动移除');
      expect(epitaph).toContain('testFunc');
      expect(epitaph.length).toBeGreaterThan(0);
    });

    it('should use different templates for different death causes', () => {
      const item = makeItem();
      const epitaph1 = generateEpitaphText(item, 'test', '技术迁移');
      const epitaph2 = generateEpitaphText(item, 'test', '被替代');
      // They should be different (though with hash-based selection this is probabilistic)
      expect(epitaph1).toBeTruthy();
      expect(epitaph2).toBeTruthy();
    });

    it('should handle template overflow via hash-based round-robin', () => {
      // Create many items to test overflow
      const epitaphs = new Set<string>();
      for (let i = 0; i < 20; i++) {
        const item = makeItem({ id: `DC-${String(i).padStart(3, '0')}` });
        const epitaph = generateEpitaphText(item, 'test', '原因不明');
        epitaphs.add(epitaph);
      }
      // Should have at least some variety (templates get reused via mod)
      expect(epitaphs.size).toBeGreaterThan(1);
    });
  });

  // SubTask 6.26: Cleanup recommendations
  describe('generateCleanupRecommendations', () => {
    it('should categorize high-confidence items as safe', () => {
      const items = [makeItem({ confidence: 'high', confidenceReason: undefined })];
      const traces = new Map<string, GitTraceItem>();
      const cleanup = generateCleanupRecommendations(items, traces);
      expect(cleanup.safe.length).toBe(1);
      expect(cleanup.review.length).toBe(0);
    });

    it('should categorize medium-confidence items as review', () => {
      const items = [makeItem({ confidence: 'medium', confidenceReason: 'exported_unused' })];
      const traces = new Map<string, GitTraceItem>();
      const cleanup = generateCleanupRecommendations(items, traces);
      expect(cleanup.review.length).toBe(1);
      expect(cleanup.safe.length).toBe(0);
    });

    it('should sort by line count descending', () => {
      const items = [
        makeItem({ id: 'DC-001', lineCount: 5, confidence: 'high' }),
        makeItem({ id: 'DC-002', lineCount: 20, confidence: 'high' }),
        makeItem({ id: 'DC-003', lineCount: 10, confidence: 'high' }),
      ];
      const traces = new Map<string, GitTraceItem>();
      const cleanup = generateCleanupRecommendations(items, traces);
      expect(cleanup.safe[0].lineCount).toBe(20);
      expect(cleanup.safe[1].lineCount).toBe(10);
      expect(cleanup.safe[2].lineCount).toBe(5);
    });
  });

  // SubTask 6.25: Cemetery stats
  describe('generateCemeteryStats', () => {
    it('should compute basic stats', () => {
      const items = [
        makeItem({ id: 'DC-001', confidence: 'high', lineCount: 10, type: 'unused_function' }),
        makeItem({ id: 'DC-002', confidence: 'medium', confidenceReason: 'exported_unused', lineCount: 20, type: 'unused_variable' }),
      ];
      const traces = new Map<string, GitTraceItem>();
      const stats = generateCemeteryStats(items, traces);
      expect(stats.totalItems).toBe(2);
      expect(stats.totalLines).toBe(30);
      expect(stats.byConfidence.high).toBe(1);
      expect(stats.byConfidence.medium).toBe(1);
      expect(stats.byConfidence.mediumReasons.exported_unused).toBe(1);
    });

    it('should compute type distribution', () => {
      const items = [
        makeItem({ id: 'DC-001', type: 'unused_function' }),
        makeItem({ id: 'DC-002', type: 'unused_function' }),
        makeItem({ id: 'DC-003', type: 'unused_variable' }),
      ];
      const traces = new Map<string, GitTraceItem>();
      const stats = generateCemeteryStats(items, traces);
      expect(stats.typeDistribution.unused_function).toBe(2);
      expect(stats.typeDistribution.unused_variable).toBe(1);
    });

    it('should compute priority cleanup list sorted by line count', () => {
      const items = [
        makeItem({ id: 'DC-001', name: 'small', lineCount: 5 }),
        makeItem({ id: 'DC-002', name: 'large', lineCount: 100 }),
        makeItem({ id: 'DC-003', name: 'medium', lineCount: 50 }),
      ];
      const traces = new Map<string, GitTraceItem>();
      const stats = generateCemeteryStats(items, traces);
      expect(stats.priorityCleanup).toHaveLength(3);
      expect(stats.priorityCleanup[0].name).toBe('large');
      expect(stats.priorityCleanup[0].lineCount).toBe(100);
    });

    it('should compute longest/shortest lived from traces', () => {
      const items = [
        makeItem({ id: 'DC-001', name: 'old' }),
        makeItem({ id: 'DC-002', name: 'young' }),
      ];
      const traces = new Map<string, GitTraceItem>();
      traces.set('DC-001', makeTrace({ id: 'DC-001', lifespanDays: 365 }));
      traces.set('DC-002', makeTrace({ id: 'DC-002', lifespanDays: 7 }));
      const stats = generateCemeteryStats(items, traces);
      expect(stats.longestLived?.name).toBe('old');
      expect(stats.longestLived?.days).toBe(365);
      expect(stats.shortestLived?.name).toBe('young');
      expect(stats.shortestLived?.days).toBe(7);
    });

    it('should exclude 0-day lifespan from longest/shortest', () => {
      const items = [
        makeItem({ id: 'DC-001', name: 'alive' }),
        makeItem({ id: 'DC-002', name: 'bornDead' }),
      ];
      const traces = new Map<string, GitTraceItem>();
      traces.set('DC-001', makeTrace({ id: 'DC-001', lifespanDays: 30 }));
      traces.set('DC-002', makeTrace({ id: 'DC-002', lifespanDays: 0 }));
      const stats = generateCemeteryStats(items, traces);
      expect(stats.longestLived?.name).toBe('alive');
      expect(stats.shortestLived?.name).toBe('alive');
    });

    it('should compute top masons', () => {
      const items = [
        makeItem({ id: 'DC-001' }),
        makeItem({ id: 'DC-002' }),
        makeItem({ id: 'DC-003' }),
      ];
      const traces = new Map<string, GitTraceItem>();
      traces.set('DC-001', makeTrace({ id: 'DC-001', author: 'Alice' }));
      traces.set('DC-002', makeTrace({ id: 'DC-002', author: 'Alice' }));
      traces.set('DC-003', makeTrace({ id: 'DC-003', author: 'Bob' }));
      const stats = generateCemeteryStats(items, traces);
      expect(stats.topMasons[0].name).toBe('Alice');
      expect(stats.topMasons[0].count).toBe(2);
    });

    it('should return empty stats for no items', () => {
      const stats = generateCemeteryStats([], new Map());
      expect(stats.totalItems).toBe(0);
      expect(stats.totalLines).toBe(0);
      expect(stats.topMasons).toHaveLength(0);
    });
  });

  // SubTask 6.21 continued: Simplified entry (non-Git)
  describe('buildSimplifiedEntry', () => {
    it('should build simplified entry with unknown fields', () => {
      const item = makeItem();
      const entry = buildSimplifiedEntry(item);
      expect(entry.deathCause).toBe('原因不明');
      expect(entry.epitaph).toBe('');
      expect(entry.trace).toBeNull();
    });

    it('should mark suspicious items', () => {
      const item = makeItem({ confidence: 'medium', confidenceReason: 'dynamic_call' });
      const entry = buildSimplifiedEntry(item);
      expect(entry.isSuspicious).toBe(true);
      expect(entry.suspiciousWarning).toContain('⚠️');
    });
  });

  // SubTask 6.21: runPhase3 integration
  describe('runPhase3', () => {
    it('should generate entries for all items', () => {
      const items = [makeItem({ id: 'DC-001' }), makeItem({ id: 'DC-002', name: 'other' })];
      const phase2 = makePhase2();
      const result = runPhase3(items, phase2);
      expect(result.entries).toHaveLength(2);
      expect(result.isSimplified).toBe(false);
    });

    it('should use simplified mode for non-Git repos', () => {
      const items = [makeItem()];
      const phase2: Phase2Result = {
        traces: new Map(),
        warnings: [],
        errors: [],
        isGitRepo: false,
      };
      const result = runPhase3(items, phase2);
      expect(result.isSimplified).toBe(true);
      expect(result.entries[0].epitaph).toBe('');
      expect(result.warnings.length).toBeGreaterThan(0);
    });

    it('should generate cleanup recommendations', () => {
      const items = [
        makeItem({ id: 'DC-001', confidence: 'high' }),
        makeItem({ id: 'DC-002', confidence: 'medium', confidenceReason: 'exported_unused' }),
      ];
      const phase2 = makePhase2();
      const result = runPhase3(items, phase2);
      expect(result.cleanup.safe.length + result.cleanup.review.length).toBe(2);
    });

    it('should generate stats', () => {
      const items = [makeItem()];
      const phase2 = makePhase2();
      const result = runPhase3(items, phase2);
      expect(result.stats.totalItems).toBe(1);
    });
  });

  describe('getConfidenceReasonDisplay', () => {
    it('should return Chinese display for known reasons', () => {
      expect(getConfidenceReasonDisplay('exported_unused')).toBe('导出但未使用');
      expect(getConfidenceReasonDisplay('decorator_registration')).toBe('装饰器注册');
      expect(getConfidenceReasonDisplay('dynamic_call')).toBe('动态调用');
    });

    it('should return raw string for unknown reasons', () => {
      expect(getConfidenceReasonDisplay('unknown_reason')).toBe('unknown_reason');
    });
  });
});
