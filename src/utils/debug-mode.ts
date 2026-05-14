import { writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// =============================================================================
// Types
// =============================================================================

export interface DebugConfig {
  verbose: boolean;
  debugLogPath?: string;
  verboseTimestamps: boolean;
}

export interface DebugEntry {
  timestamp: string;
  phase: string;
  category: string;
  message: string;
  data?: Record<string, unknown>;
}

// =============================================================================
// Debug Logger (SubTask 20.1, 20.5, 20.6)
// =============================================================================

let globalConfig: DebugConfig = {
  verbose: false,
  verboseTimestamps: false,
};

let logFileInitialized = false;

export function initDebugMode(config: DebugConfig): void {
  globalConfig = config;
  logFileInitialized = false;

  if (config.debugLogPath) {
    // Create/overwrite the log file
    try {
      const dir = dirname(config.debugLogPath);
      if (dir && !existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
      writeFileSync(config.debugLogPath, '', 'utf-8');
      logFileInitialized = true;
    } catch (error) {
      console.error(`[错误] 无法创建调试日志文件: ${error}`);
    }
  }
}

export function isVerbose(): boolean {
  return globalConfig.verbose;
}

export function getDebugConfig(): DebugConfig {
  return { ...globalConfig };
}

// =============================================================================
// Debug Output (SubTask 20.2, 20.3, 20.4)
// =============================================================================

/**
 * Log a debug message. Only outputs when --verbose is enabled.
 * Outputs to stderr (does not affect stdout report).
 */
export function debugLog(
  phase: string,
  category: string,
  message: string,
  data?: Record<string, unknown>
): void {
  if (!globalConfig.verbose && !globalConfig.debugLogPath) return;

  const entry = createDebugEntry(phase, category, message, data);

  // Output to stderr if verbose
  if (globalConfig.verbose) {
    const line = formatDebugLine(entry);
    process.stderr.write(line + '\n');
  }

  // Write to log file if configured
  if (globalConfig.debugLogPath && logFileInitialized) {
    const jsonLine = JSON.stringify(entry);
    try {
      appendFileSync(globalConfig.debugLogPath, jsonLine + '\n', 'utf-8');
    } catch {
      // silently ignore log write errors
    }
  }
}

/**
 * Log Phase 1 debug info (SubTask 20.2)
 */
export function debugPhase1(
  category: string,
  message: string,
  data?: Record<string, unknown>
): void {
  debugLog('Phase 1', category, message, data);
}

/**
 * Log Phase 2 debug info (SubTask 20.3)
 */
export function debugPhase2(
  category: string,
  message: string,
  data?: Record<string, unknown>
): void {
  debugLog('Phase 2', category, message, data);
}

/**
 * Log performance metrics (SubTask 20.4)
 */
export function debugPerformance(
  category: string,
  message: string,
  data?: Record<string, unknown>
): void {
  debugLog('Performance', category, message, data);
}

// =============================================================================
// Performance Timer (SubTask 20.4)
// =============================================================================

const timers = new Map<string, number>();

export function startTimer(label: string): void {
  timers.set(label, Date.now());
}

export function endTimer(label: string): number {
  const start = timers.get(label);
  if (start === undefined) return 0;

  const elapsed = Date.now() - start;
  timers.delete(label);

  debugPerformance('Timer', `${label}: ${elapsed}ms`, {
    label,
    elapsedMs: elapsed,
  });

  return elapsed;
}

/**
 * Measure and log the execution time of an async function.
 */
export async function measureAsync<T>(
  label: string,
  fn: () => Promise<T>
): Promise<{ result: T; elapsedMs: number }> {
  startTimer(label);
  const result = await fn();
  const elapsedMs = endTimer(label);
  return { result, elapsedMs };
}

// =============================================================================
// Formatting
// =============================================================================

function createDebugEntry(
  phase: string,
  category: string,
  message: string,
  data?: Record<string, unknown>
): DebugEntry {
  const entry: DebugEntry = {
    timestamp: new Date().toISOString(),
    phase,
    category,
    message,
  };

  if (data !== undefined) {
    entry.data = data;
  }

  return entry;
}

function formatDebugLine(entry: DebugEntry): string {
  const parts: string[] = ['[DEBUG]'];

  if (globalConfig.verboseTimestamps) {
    parts.push(`[${entry.timestamp}]`);
  }

  parts.push(`[${entry.phase}]`);
  parts.push(`[${entry.category}]`);
  parts.push(entry.message);

  if (entry.data) {
    try {
      parts.push(JSON.stringify(entry.data));
    } catch {
      parts.push('[circular]');
    }
  }

  return parts.join(' ');
}

// =============================================================================
// CLI Argument Parsing (SubTask 20.1)
// =============================================================================

export function parseDebugArgs(args: string[]): DebugConfig {
  const config: DebugConfig = {
    verbose: false,
    verboseTimestamps: false,
  };

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--verbose' || args[i] === '-v') {
      config.verbose = true;
    }
    if (args[i] === '--debug-log' && args[i + 1]) {
      config.debugLogPath = args[++i];
    }
    if (args[i] === '--verbose-timestamps') {
      config.verboseTimestamps = true;
    }
  }

  return config;
}
