import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  initDebugMode,
  isVerbose,
  getDebugConfig,
  debugLog,
  debugPhase1,
  debugPhase2,
  debugPerformance,
  startTimer,
  endTimer,
  measureAsync,
  parseDebugArgs,
} from '../../src/utils/debug-mode.js';

const TEST_DIR = join(import.meta.dirname, '.test-tmp-debug');

function createTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
  mkdirSync(TEST_DIR, { recursive: true });
}

function cleanupTestDir() {
  if (existsSync(TEST_DIR)) rmSync(TEST_DIR, { recursive: true });
}

describe('debug-mode', () => {
  beforeEach(createTestDir);
  afterEach(cleanupTestDir);

  // SubTask 22.13: Debug mode unit tests

  describe('parseDebugArgs', () => {
    it('should parse --verbose flag', () => {
      const config = parseDebugArgs(['--verbose']);
      expect(config.verbose).toBe(true);
    });

    it('should parse -v flag', () => {
      const config = parseDebugArgs(['-v']);
      expect(config.verbose).toBe(true);
    });

    it('should parse --debug-log path', () => {
      const config = parseDebugArgs(['--debug-log', '/tmp/debug.jsonl']);
      expect(config.debugLogPath).toBe('/tmp/debug.jsonl');
    });

    it('should parse --verbose-timestamps flag', () => {
      const config = parseDebugArgs(['--verbose-timestamps']);
      expect(config.verboseTimestamps).toBe(true);
    });

    it('should parse combined flags', () => {
      const config = parseDebugArgs(['--verbose', '--debug-log', '/tmp/log.jsonl', '--verbose-timestamps']);
      expect(config.verbose).toBe(true);
      expect(config.debugLogPath).toBe('/tmp/log.jsonl');
      expect(config.verboseTimestamps).toBe(true);
    });

    it('should default to disabled', () => {
      const config = parseDebugArgs([]);
      expect(config.verbose).toBe(false);
      expect(config.debugLogPath).toBeUndefined();
      expect(config.verboseTimestamps).toBe(false);
    });
  });

  describe('initDebugMode', () => {
    it('should initialize with verbose disabled', () => {
      initDebugMode({ verbose: false, verboseTimestamps: false });
      expect(isVerbose()).toBe(false);
    });

    it('should initialize with verbose enabled', () => {
      initDebugMode({ verbose: true, verboseTimestamps: false });
      expect(isVerbose()).toBe(true);
    });

    it('should create debug log file', () => {
      const logPath = join(TEST_DIR, 'debug.jsonl');
      initDebugMode({ verbose: false, debugLogPath: logPath, verboseTimestamps: false });
      expect(existsSync(logPath)).toBe(true);
    });
  });

  describe('debugLog', () => {
    it('should not output when verbose is disabled', () => {
      initDebugMode({ verbose: false, verboseTimestamps: false });
      // Should not throw
      debugLog('Phase 1', 'Test', 'message');
    });

    it('should write to log file when configured', () => {
      const logPath = join(TEST_DIR, 'debug.jsonl');
      initDebugMode({ verbose: false, debugLogPath: logPath, verboseTimestamps: false });

      debugLog('Phase 1', 'Test', 'test message', { key: 'value' });

      const content = readFileSync(logPath, 'utf-8').trim();
      const entry = JSON.parse(content);
      expect(entry.phase).toBe('Phase 1');
      expect(entry.category).toBe('Test');
      expect(entry.message).toBe('test message');
      expect(entry.data.key).toBe('value');
    });

    it('should write multiple entries as JSON Lines', () => {
      const logPath = join(TEST_DIR, 'debug.jsonl');
      initDebugMode({ verbose: false, debugLogPath: logPath, verboseTimestamps: false });

      debugLog('Phase 1', 'Scan', 'scanning file 1');
      debugLog('Phase 1', 'Scan', 'scanning file 2');

      const lines = readFileSync(logPath, 'utf-8').trim().split('\n');
      expect(lines).toHaveLength(2);
      expect(JSON.parse(lines[0]).message).toBe('scanning file 1');
      expect(JSON.parse(lines[1]).message).toBe('scanning file 2');
    });
  });

  describe('debugPhase1 / debugPhase2 / debugPerformance', () => {
    it('should log with correct phase prefix', () => {
      const logPath = join(TEST_DIR, 'debug.jsonl');
      initDebugMode({ verbose: false, debugLogPath: logPath, verboseTimestamps: false });

      debugPhase1('Scan', 'phase 1 message');
      debugPhase2('Git', 'phase 2 message');
      debugPerformance('Timer', 'perf message');

      const lines = readFileSync(logPath, 'utf-8').trim().split('\n');
      expect(JSON.parse(lines[0]).phase).toBe('Phase 1');
      expect(JSON.parse(lines[1]).phase).toBe('Phase 2');
      expect(JSON.parse(lines[2]).phase).toBe('Performance');
    });
  });

  describe('startTimer / endTimer', () => {
    it('should measure elapsed time', () => {
      const logPath = join(TEST_DIR, 'debug.jsonl');
      initDebugMode({ verbose: false, debugLogPath: logPath, verboseTimestamps: false });

      startTimer('test');
      // Simulate some work
      const start = Date.now();
      while (Date.now() - start < 10) { /* wait */ }
      const elapsed = endTimer('test');

      expect(elapsed).toBeGreaterThanOrEqual(0);
    });

    it('should return 0 for non-existent timer', () => {
      initDebugMode({ verbose: false, verboseTimestamps: false });
      const elapsed = endTimer('nonexistent');
      expect(elapsed).toBe(0);
    });
  });

  describe('measureAsync', () => {
    it('should measure async function execution', async () => {
      const logPath = join(TEST_DIR, 'debug.jsonl');
      initDebugMode({ verbose: false, debugLogPath: logPath, verboseTimestamps: false });

      const { result, elapsedMs } = await measureAsync('async-test', async () => {
        return 42;
      });

      expect(result).toBe(42);
      expect(elapsedMs).toBeGreaterThanOrEqual(0);
    });
  });
});
