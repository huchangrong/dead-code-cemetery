import { describe, it, expect } from 'vitest';
import { markSuspiciousDeadCode } from '../../src/analyzers/suspicious-detector.js';
import type { DeadCodeItem } from '../../src/types.js';

function makeItem(overrides: Partial<DeadCodeItem> = {}): DeadCodeItem {
  return {
    id: 'DC-001',
    type: 'unused_function',
    name: 'myFunc',
    file: 'src/app.ts',
    startLine: 10,
    endLine: 15,
    lineCount: 6,
    confidence: 'high',
    codeSnippet: 'function myFunc() {}',
    referencedBy: [],
    references: [],
    ...overrides,
  };
}

describe('suspicious-detector', () => {
  // SubTask 6.9: Suspicious dead code detection
  describe('markSuspiciousDeadCode', () => {
    describe('dynamic_call detection', () => {
      it('should mark item as dynamic_call when name appears in string literal', () => {
        const item = makeItem({ name: 'handleClick' });
        const allFiles = new Map<string, string>();
        allFiles.set('src/app.ts', 'function handleClick() {}');
        allFiles.set('src/events.ts', "emitter.on('handleClick', callback)");

        markSuspiciousDeadCode([item], '/project', allFiles);

        expect(item.confidence).toBe('medium');
        expect(item.confidenceReason).toBe('dynamic_call');
      });

      it('should mark item as dynamic_call when name appears in call/apply', () => {
        const item = makeItem({ name: 'process' });
        const allFiles = new Map<string, string>();
        allFiles.set('src/app.ts', 'function process() {}');
        allFiles.set('src/dispatch.ts', "dispatch('process', data)");

        markSuspiciousDeadCode([item], '/project', allFiles);

        expect(item.confidence).toBe('medium');
        expect(item.confidenceReason).toBe('dynamic_call');
      });

      it('should not mark item when name does not appear in strings', () => {
        const item = makeItem({ name: 'unusedFunc' });
        const allFiles = new Map<string, string>();
        allFiles.set('src/app.ts', 'function unusedFunc() {}');
        allFiles.set('src/other.ts', 'const x = 1;');

        markSuspiciousDeadCode([item], '/project', allFiles);

        expect(item.confidence).toBe('high');
        expect(item.confidenceReason).toBeUndefined();
      });
    });

    describe('dynamic_import detection', () => {
      it('should mark item when name appears in dynamic import template', () => {
        const item = makeItem({ name: 'MyModule' });
        const allFiles = new Map<string, string>();
        allFiles.set('src/app.ts', 'class MyModule {}');
        allFiles.set('src/loader.ts', 'import(`./modules/${MyModule}`)');

        markSuspiciousDeadCode([item], '/project', allFiles);

        expect(item.confidence).toBe('medium');
        expect(item.confidenceReason).toBe('dynamic_import');
      });
    });

    describe('global_registration detection', () => {
      it('should mark item when registered to window', () => {
        const item = makeItem({ name: 'myGlobal' });
        const allFiles = new Map<string, string>();
        allFiles.set('src/app.ts', 'function myGlobal() {}');
        allFiles.set('src/setup.ts', 'window.myGlobal = myGlobal;');

        markSuspiciousDeadCode([item], '/project', allFiles);

        expect(item.confidence).toBe('medium');
        expect(item.confidenceReason).toBe('global_registration');
      });

      it('should mark item when registered via module.exports', () => {
        const item = makeItem({ name: 'helper' });
        const allFiles = new Map<string, string>();
        allFiles.set('src/app.ts', 'function helper() {}');
        allFiles.set('src/index.ts', "module.exports['helper'] = helper;");

        markSuspiciousDeadCode([item], '/project', allFiles);

        expect(item.confidence).toBe('medium');
        // dynamic_call is checked first (name in string literal), so it takes priority
        expect(['dynamic_call', 'global_registration']).toContain(item.confidenceReason);
      });

      it('should mark item when registered via Vue.component', () => {
        const item = makeItem({ name: 'MyWidget' });
        const allFiles = new Map<string, string>();
        allFiles.set('src/app.ts', 'class MyWidget {}');
        allFiles.set('src/register.ts', "Vue.component('MyWidget', MyWidget);");

        markSuspiciousDeadCode([item], '/project', allFiles);

        expect(item.confidence).toBe('medium');
        // dynamic_call is checked first (name in string literal), so it takes priority
        expect(['dynamic_call', 'global_registration']).toContain(item.confidenceReason);
      });
    });

    describe('edge cases', () => {
      it('should not modify medium-confidence items', () => {
        const item = makeItem({ confidence: 'medium', confidenceReason: 'exported_unused' });
        const allFiles = new Map<string, string>();
        allFiles.set('src/app.ts', "window.myFunc = myFunc;");

        markSuspiciousDeadCode([item], '/project', allFiles);

        expect(item.confidence).toBe('medium');
        expect(item.confidenceReason).toBe('exported_unused');
      });

      it('should handle empty allFiles', () => {
        const item = makeItem();
        markSuspiciousDeadCode([item], '/project', new Map());
        expect(item.confidence).toBe('high');
      });

      it('should handle multiple items', () => {
        const items = [
          makeItem({ id: 'DC-001', name: 'dynamicFunc' }),
          makeItem({ id: 'DC-002', name: 'staticFunc' }),
        ];
        const allFiles = new Map<string, string>();
        allFiles.set('src/app.ts', "emitter.on('dynamicFunc', cb)");

        markSuspiciousDeadCode(items, '/project', allFiles);

        expect(items[0].confidenceReason).toBe('dynamic_call');
        expect(items[1].confidenceReason).toBeUndefined();
      });
    });
  });
});
