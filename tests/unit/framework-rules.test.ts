import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  loadFrameworkRules,
  loadPreset,
  loadMergedRules,
  resolveRules,
  isDecoratorWhitelisted,
  matchesSuspiciousPattern,
  matchesExcludePattern,
  VALID_PRESETS,
  type FrameworkRules,
} from '../../src/config/framework-rules.js';

const TEST_DIR = join(import.meta.dirname, '.test-tmp-rules');

function createTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
  mkdirSync(TEST_DIR, { recursive: true });
}

function cleanupTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

describe('framework-rules', () => {
  beforeEach(createTestDir);
  afterEach(cleanupTestDir);

  // SubTask 22.11: Framework rules plugin unit tests

  describe('loadFrameworkRules', () => {
    it('should return empty rules when no rules file exists', () => {
      const rules = loadFrameworkRules(TEST_DIR);
      expect(rules.entryFiles).toEqual([]);
      expect(rules.excludePatterns).toEqual([]);
      expect(rules.suspiciousPatterns).toEqual([]);
      expect(rules.decoratorWhitelist).toEqual([]);
    });

    it('should load valid rules file', () => {
      const rulesContent = `
module.exports = {
  entryFiles: ['src/pages/**/*.tsx'],
  excludePatterns: ['**/migrations/**'],
  suspiciousPatterns: [
    { pattern: '^use[A-Z]', reason: 'react_hook' }
  ],
  decoratorWhitelist: ['@Injectable', '@Controller']
};
`;
      writeFileSync(join(TEST_DIR, '.deadcode-rules.js'), rulesContent);

      const rules = loadFrameworkRules(TEST_DIR);
      expect(rules.entryFiles).toEqual(['src/pages/**/*.tsx']);
      expect(rules.excludePatterns).toEqual(['**/migrations/**']);
      expect(rules.suspiciousPatterns).toHaveLength(1);
      expect(rules.suspiciousPatterns[0].reason).toBe('react_hook');
      expect(rules.decoratorWhitelist).toEqual(['@Injectable', '@Controller']);
    });

    it('should handle invalid rules file gracefully', () => {
      writeFileSync(join(TEST_DIR, '.deadcode-rules.js'), 'invalid javascript {{{');

      const rules = loadFrameworkRules(TEST_DIR);
      expect(rules.entryFiles).toEqual([]);
    });

    it('should validate entryFiles must be string array', () => {
      const rulesContent = `
module.exports = {
  entryFiles: [123, true]
};
`;
      writeFileSync(join(TEST_DIR, '.deadcode-rules.js'), rulesContent);

      const rules = loadFrameworkRules(TEST_DIR);
      expect(rules.entryFiles).toEqual([]);
    });

    it('should validate suspiciousPatterns regex validity', () => {
      const rulesContent = `
module.exports = {
  suspiciousPatterns: [
    { pattern: '[invalid', reason: 'bad' },
    { pattern: '^valid$', reason: 'good' }
  ]
};
`;
      writeFileSync(join(TEST_DIR, '.deadcode-rules.js'), rulesContent);

      const rules = loadFrameworkRules(TEST_DIR);
      // Invalid pattern should be skipped, valid one kept
      expect(rules.suspiciousPatterns).toHaveLength(1);
      expect(rules.suspiciousPatterns[0].reason).toBe('good');
    });
  });

  describe('loadPreset', () => {
    it('should load nextjs preset', () => {
      const preset = loadPreset('nextjs');
      expect(preset).not.toBeNull();
      expect(preset!.entryFiles.length).toBeGreaterThan(0);
      expect(preset!.suspiciousPatterns.length).toBeGreaterThan(0);
    });

    it('should load nestjs preset with decorator whitelist', () => {
      const preset = loadPreset('nestjs');
      expect(preset).not.toBeNull();
      expect(preset!.decoratorWhitelist).toContain('@Injectable');
      expect(preset!.decoratorWhitelist).toContain('@Controller');
    });

    it('should load angular preset', () => {
      const preset = loadPreset('angular');
      expect(preset).not.toBeNull();
      expect(preset!.decoratorWhitelist).toContain('@Component');
    });

    it('should load spring-boot preset', () => {
      const preset = loadPreset('spring-boot');
      expect(preset).not.toBeNull();
      expect(preset!.decoratorWhitelist).toContain('@SpringBootApplication');
    });

    it('should return null for unknown preset', () => {
      const preset = loadPreset('unknown-framework');
      expect(preset).toBeNull();
    });

    it('should have all valid presets listed', () => {
      expect(VALID_PRESETS).toContain('nextjs');
      expect(VALID_PRESETS).toContain('nestjs');
      expect(VALID_PRESETS).toContain('angular');
      expect(VALID_PRESETS).toContain('vue');
      expect(VALID_PRESETS).toContain('react');
      expect(VALID_PRESETS).toContain('express');
      expect(VALID_PRESETS).toContain('fastapi');
      expect(VALID_PRESETS).toContain('django');
      expect(VALID_PRESETS).toContain('spring-boot');
    });
  });

  describe('loadMergedRules', () => {
    it('should merge preset and user rules', () => {
      const rulesContent = `
module.exports = {
  entryFiles: ['custom-entry.ts'],
  decoratorWhitelist: ['@Custom']
};
`;
      writeFileSync(join(TEST_DIR, '.deadcode-rules.js'), rulesContent);

      const merged = loadMergedRules(TEST_DIR, 'nestjs');
      // Should have preset's entries + user's entries
      expect(merged.entryFiles).toContain('custom-entry.ts');
      expect(merged.entryFiles.length).toBeGreaterThan(1);
      // Should have both decorator whitelists
      expect(merged.decoratorWhitelist).toContain('@Custom');
      expect(merged.decoratorWhitelist).toContain('@Injectable');
    });

    it('should work without preset', () => {
      const merged = loadMergedRules(TEST_DIR);
      expect(merged.entryFiles).toEqual([]);
    });
  });

  describe('isDecoratorWhitelisted', () => {
    it('should match decorator with @ prefix', () => {
      expect(isDecoratorWhitelisted('@Injectable', ['@Injectable'])).toBe(true);
    });

    it('should match decorator without @ prefix', () => {
      expect(isDecoratorWhitelisted('Injectable', ['@Injectable'])).toBe(true);
    });

    it('should not match non-whitelisted decorator', () => {
      expect(isDecoratorWhitelisted('@Unknown', ['@Injectable'])).toBe(false);
    });

    it('should handle empty whitelist', () => {
      expect(isDecoratorWhitelisted('@Injectable', [])).toBe(false);
    });
  });

  describe('matchesSuspiciousPattern', () => {
    it('should match pattern and return reason', () => {
      const patterns = [{ regex: /^use[A-Z]/, reason: 'react_hook' }];
      expect(matchesSuspiciousPattern('useEffect', patterns)).toBe('react_hook');
    });

    it('should return null for no match', () => {
      const patterns = [{ regex: /^use[A-Z]/, reason: 'react_hook' }];
      expect(matchesSuspiciousPattern('handleClick', patterns)).toBeNull();
    });

    it('should return first matching reason', () => {
      const patterns = [
        { regex: /^use/, reason: 'hook' },
        { regex: /^use[A-Z]/, reason: 'react_hook' },
      ];
      expect(matchesSuspiciousPattern('useState', patterns)).toBe('hook');
    });
  });

  describe('matchesExcludePattern', () => {
    it('should match simple glob pattern', () => {
      expect(matchesExcludePattern('src/migrations/001.ts', ['**/migrations/**'])).toBe(true);
    });

    it('should not match unrelated path', () => {
      expect(matchesExcludePattern('src/app.ts', ['**/migrations/**'])).toBe(false);
    });

    it('should match dot-prefixed directories', () => {
      expect(matchesExcludePattern('.next/static/chunk.js', ['**/.next/**'])).toBe(true);
    });
  });
});
