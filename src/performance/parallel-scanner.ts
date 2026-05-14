import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import type { DeadCodeItem } from '../scanners/js-ts-scanner.js';
import type { SupportedLanguage } from '../analyzers/language-detector.js';

// =============================================================================
// 类型定义
// =============================================================================

interface ParallelScanConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  entryFiles?: string[];
}

interface ParallelScanResult {
  items: DeadCodeItem[];
  language: SupportedLanguage;
  duration: number;
  fileCount: number;
}

interface ParallelPerformanceMetrics {
  totalTime: number;
  serialEstimate: number;
  speedupRatio: number;
  languageTimings: Record<string, number>;
}

interface WorkerMessage {
  type: 'result' | 'error';
  data?: DeadCodeItem[];
  error?: string;
  language?: string;
  duration?: number;
  fileCount?: number;
}

// =============================================================================
// 常量
// =============================================================================

const FILES_PER_BATCH = 100;

// =============================================================================
// Worker Threads 池管理 (12.1)
// =============================================================================

function getMaxParallelism(): number {
  const cpuCount = cpus().length;
  return Math.max(1, cpuCount - 1);
}

// =============================================================================
// 分批逻辑 (12.3)
// =============================================================================

function batchFiles(files: string[], batchSize: number = FILES_PER_BATCH): string[][] {
  const batches: string[][] = [];
  for (let i = 0; i < files.length; i += batchSize) {
    batches.push(files.slice(i, i + batchSize));
  }
  return batches;
}

// =============================================================================
// Worker 执行器 (12.2)
// =============================================================================

function runWorker(
  language: SupportedLanguage,
  files: string[],
  config: ParallelScanConfig
): Promise<ParallelScanResult> {
  return new Promise((resolve, reject) => {
    const startTime = Date.now();

    const worker = new Worker(new URL('./parallel-worker.js', import.meta.url), {
      workerData: { language, files, config },
    });

    const timeout = setTimeout(() => {
      worker.terminate();
      reject(new Error(`Worker for ${language} timed out`));
    }, 120000); // 2 分钟超时

    worker.on('message', (msg: WorkerMessage) => {
      clearTimeout(timeout);
      if (msg.type === 'result') {
        resolve({
          items: msg.data || [],
          language,
          duration: Date.now() - startTime,
          fileCount: files.length,
        });
      } else {
        reject(new Error(msg.error || 'Unknown worker error'));
      }
    });

    worker.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    worker.on('exit', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        reject(new Error(`Worker exited with code ${code}`));
      }
    });
  });
}

// =============================================================================
// 单语言内文件分批并行扫描 (12.3 + 12.4)
// =============================================================================

async function scanLanguageParallel(
  language: SupportedLanguage,
  files: string[],
  config: ParallelScanConfig,
  maxParallel: number
): Promise<ParallelScanResult> {
  const startTime = Date.now();
  const batches = batchFiles(files);

  if (batches.length <= 1) {
    // 文件数量少，直接串行扫描
    try {
      return await runWorker(language, files, config);
    } catch {
      return { items: [], language, duration: Date.now() - startTime, fileCount: files.length };
    }
  }

  // 多批次并行扫描
  const allItems: DeadCodeItem[] = [];
  const semaphore = new Semaphore(maxParallel);

  const batchPromises = batches.map(async (batch) => {
    await semaphore.acquire();
    try {
      const result = await runWorker(language, batch, config);
      return result.items;
    } catch {
      return [];
    } finally {
      semaphore.release();
    }
  });

  const batchResults = await Promise.all(batchPromises);

  // 合并批次结果 (12.4)
  for (const batchItems of batchResults) {
    allItems.push(...batchItems);
  }

  // 跨批次去重
  const deduplicated = deduplicateAcrossBatches(allItems);

  return {
    items: deduplicated,
    language,
    duration: Date.now() - startTime,
    fileCount: files.length,
  };
}

// =============================================================================
// 批次间结果合并 (12.4)
// =============================================================================

function deduplicateAcrossBatches(items: DeadCodeItem[]): DeadCodeItem[] {
  const seen = new Map<string, DeadCodeItem>();

  for (const item of items) {
    const key = `${item.file}:${item.startLine}:${item.name}`;
    const existing = seen.get(key);

    if (!existing) {
      seen.set(key, item);
    } else {
      // 保留置信度更高的
      if (item.confidence === 'high' && existing.confidence !== 'high') {
        seen.set(key, item);
      }
      // 合并引用关系
      if (item.referencedBy) {
        for (const ref of item.referencedBy) {
          if (!existing.referencedBy.includes(ref)) {
            existing.referencedBy.push(ref);
          }
        }
      }
      if (item.references) {
        for (const ref of item.references) {
          if (!existing.references.includes(ref)) {
            existing.references.push(ref);
          }
        }
      }
    }
  }

  return Array.from(seen.values());
}

// =============================================================================
// 信号量
// =============================================================================

class Semaphore {
  private permits: number;
  private queue: Array<() => void> = [];

  constructor(permits: number) {
    this.permits = permits;
  }

  async acquire(): Promise<void> {
    if (this.permits > 0) {
      this.permits--;
      return;
    }
    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }

  release(): void {
    const next = this.queue.shift();
    if (next) {
      next();
    } else {
      this.permits++;
    }
  }
}

// =============================================================================
// 并行扫描降级 (12.6)
// =============================================================================

function isWorkerThreadsAvailable(): boolean {
  try {
    // 检查 Worker Threads 是否可用
    return typeof Worker === 'function' && isMainThread;
  } catch {
    return false;
  }
}

// =============================================================================
// 多语言并行扫描主入口 (12.2)
// =============================================================================

export async function scanParallel(
  languageFiles: Map<SupportedLanguage, string[]>,
  config: ParallelScanConfig
): Promise<{
  results: ParallelScanResult[];
  metrics: ParallelPerformanceMetrics;
  degraded: boolean;
}> {
  const startTime = Date.now();
  const maxParallel = getMaxParallelism();

  // 检查 Worker Threads 可用性 (12.6)
  if (!isWorkerThreadsAvailable()) {
    console.error('[警告] Worker Threads 不可用，降级为串行扫描');
    const results = await scanSerial(languageFiles, config);
    const totalTime = Date.now() - startTime;

    return {
      results,
      metrics: {
        totalTime,
        serialEstimate: totalTime,
        speedupRatio: 1,
        languageTimings: Object.fromEntries(
          results.map((r) => [r.language, r.duration])
        ),
      },
      degraded: true,
    };
  }

  // 并行扫描每种语言 (12.2)
  const results: ParallelScanResult[] = [];
  const languageTimings: Record<string, number> = {};

  const languagePromises = [...languageFiles.entries()].map(
    async ([language, files]) => {
      const result = await scanLanguageParallel(
        language,
        files,
        config,
        maxParallel
      );
      return result;
    }
  );

  const languageResults = await Promise.all(languagePromises);
  results.push(...languageResults);

  for (const result of results) {
    languageTimings[result.language] = result.duration;
  }

  const totalTime = Date.now() - startTime;

  // 估算串行时间（各语言时间之和）
  const serialEstimate = results.reduce((sum, r) => sum + r.duration, 0);
  const speedupRatio = serialEstimate > 0 ? serialEstimate / totalTime : 1;

  return {
    results,
    metrics: {
      totalTime,
      serialEstimate,
      speedupRatio,
      languageTimings,
    },
    degraded: false,
  };
}

// =============================================================================
// 串行扫描降级方案
// =============================================================================

async function scanSerial(
  languageFiles: Map<SupportedLanguage, string[]>,
  config: ParallelScanConfig
): Promise<ParallelScanResult[]> {
  const results: ParallelScanResult[] = [];

  for (const [language, files] of languageFiles) {
    const startTime = Date.now();
    try {
      const result = await runWorker(language, files, config);
      results.push(result);
    } catch {
      results.push({
        items: [],
        language,
        duration: Date.now() - startTime,
        fileCount: files.length,
      });
    }
  }

  return results;
}

// =============================================================================
// 性能指标输出 (12.5)
// =============================================================================

export function formatPerformanceMetrics(metrics: ParallelPerformanceMetrics): string {
  const lines: string[] = [];

  lines.push('## 并行扫描性能指标');
  lines.push('');
  lines.push(`- **总扫描时间**: ${metrics.totalTime}ms`);
  lines.push(`- **串行预估时间**: ${metrics.serialEstimate}ms`);
  lines.push(`- **加速比**: ${metrics.speedupRatio.toFixed(2)}x`);
  lines.push('');
  lines.push('### 各语言扫描耗时');
  lines.push('');

  for (const [language, duration] of Object.entries(metrics.languageTimings)) {
    lines.push(`- ${language}: ${duration}ms`);
  }

  return lines.join('\n');
}
