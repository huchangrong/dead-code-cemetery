import { existsSync, readFileSync, writeFileSync, unlinkSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { DeadCodeItem } from '../scanners/js-ts-scanner.js';
import type { GitTraceItem } from '../git/git-archaeology.js';

// =============================================================================
// 类型定义
// =============================================================================

interface CacheFileVersion {
  version: string;
  timestamp: string;
  scanConfig: CacheScanConfig;
  files: Record<string, string>; // filePath -> SHA-256 hash
  results: DeadCodeItem[];
  gitHistory: Record<string, GitTraceItem>;
}

interface CacheScanConfig {
  language?: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  includeTests: boolean;
  crossPackage: boolean;
}

interface CacheValidationResult {
  valid: boolean;
  reason?: string;
}

// =============================================================================
// 常量
// =============================================================================

const CACHE_FILE_NAME = '.deadcodecache';
const CACHE_VERSION = '1.0';
const CACHE_FILE_PERMISSIONS = 0o600;

// =============================================================================
// 缓存文件读写 (11.1)
// =============================================================================

export function getCacheFilePath(projectPath: string): string {
  return join(projectPath, CACHE_FILE_NAME);
}

export function readCache(projectPath: string): CacheFileVersion | null {
  const cachePath = getCacheFilePath(projectPath);

  if (!existsSync(cachePath)) {
    return null;
  }

  try {
    const content = readFileSync(cachePath, 'utf-8');
    const cache = JSON.parse(content) as CacheFileVersion;
    return cache;
  } catch {
    return null;
  }
}

export function writeCache(projectPath: string, cache: CacheFileVersion): void {
  const cachePath = getCacheFilePath(projectPath);

  try {
    const content = JSON.stringify(cache, null, 2);
    writeFileSync(cachePath, content, 'utf-8');

    // 设置文件权限为 600 (11.6)
    try {
      chmodSync(cachePath, CACHE_FILE_PERMISSIONS);
    } catch {
      // Windows 上 chmod 可能不生效，忽略错误
    }
  } catch (error) {
    console.error(`[警告] 写入缓存文件失败: ${error}`);
  }
}

// =============================================================================
// 文件内容哈希计算 (11.2)
// =============================================================================

export function computeFileHash(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

export function computeFilesHash(
  projectPath: string,
  files: string[]
): Record<string, string> {
  const hashes: Record<string, string> = {};

  for (const file of files) {
    try {
      const fullPath = join(projectPath, file);
      if (existsSync(fullPath)) {
        const content = readFileSync(fullPath, 'utf-8');
        hashes[file] = computeFileHash(content);
      }
    } catch {
      // 忽略读取失败的文件
    }
  }

  return hashes;
}

// =============================================================================
// 缓存验证 (11.4)
// =============================================================================

export function validateCache(
  cache: CacheFileVersion | null,
  currentConfig: CacheScanConfig
): CacheValidationResult {
  if (!cache) {
    return { valid: false, reason: '缓存文件不存在' };
  }

  // 版本兼容性检查
  if (cache.version !== CACHE_VERSION) {
    return {
      valid: false,
      reason: `缓存版本不兼容: 缓存版本 ${cache.version}，当前版本 ${CACHE_VERSION}`,
    };
  }

  // 配置一致性检查
  const configMatch =
    cache.scanConfig.language === currentConfig.language &&
    cache.scanConfig.excludeExports === currentConfig.excludeExports &&
    cache.scanConfig.excludeTypes === currentConfig.excludeTypes &&
    cache.scanConfig.includeTests === currentConfig.includeTests &&
    cache.scanConfig.crossPackage === currentConfig.crossPackage &&
    arraysEqual(cache.scanConfig.excludePaths, currentConfig.excludePaths);

  if (!configMatch) {
    return { valid: false, reason: '扫描配置不一致' };
  }

  // JSON 解析完整性检查（如果能读到这一步说明 JSON 解析成功）
  if (!cache.files || !cache.results) {
    return { valid: false, reason: '缓存文件结构不完整' };
  }

  return { valid: true };
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((val, idx) => val === sortedB[idx]);
}

// =============================================================================
// 变更检测 (11.2)
// =============================================================================

export function detectChangedFiles(
  cachedFiles: Record<string, string>,
  currentFiles: Record<string, string>
): { changed: string[]; added: string[]; removed: string[] } {
  const changed: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];

  // 检测变更和新增的文件
  for (const [file, hash] of Object.entries(currentFiles)) {
    if (!cachedFiles[file]) {
      added.push(file);
    } else if (cachedFiles[file] !== hash) {
      changed.push(file);
    }
  }

  // 检测删除的文件
  for (const file of Object.keys(cachedFiles)) {
    if (!currentFiles[file]) {
      removed.push(file);
    }
  }

  return { changed, added, removed };
}

// =============================================================================
// 增量扫描执行逻辑 (11.3)
// =============================================================================

export function buildCacheConfig(params: {
  language?: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  includeTests: boolean;
  crossPackage: boolean;
}): CacheScanConfig {
  return {
    language: params.language,
    excludePaths: params.excludePaths,
    excludeExports: params.excludeExports,
    excludeTypes: params.excludeTypes,
    includeTests: params.includeTests,
    crossPackage: params.crossPackage,
  };
}

export function createCache(
  config: CacheScanConfig,
  files: Record<string, string>,
  results: DeadCodeItem[],
  gitHistory: Record<string, GitTraceItem>
): CacheFileVersion {
  return {
    version: CACHE_VERSION,
    timestamp: new Date().toISOString(),
    scanConfig: config,
    files,
    results,
    gitHistory,
  };
}

export function mergeCacheResults(
  cachedItems: DeadCodeItem[],
  newItems: DeadCodeItem[],
  changedFiles: Set<string>,
  removedFiles: Set<string>
): DeadCodeItem[] {
  // 保留未变更文件的缓存结果
  const retained = cachedItems.filter(
    (item) => !changedFiles.has(item.file) && !removedFiles.has(item.file)
  );

  // 合并新扫描结果
  return [...retained, ...newItems];
}

export function getAffectedSymbols(
  items: DeadCodeItem[],
  changedFiles: Set<string>
): Set<string> {
  const affected = new Set<string>();

  for (const item of items) {
    // 变更文件中定义的符号
    if (changedFiles.has(item.file)) {
      affected.add(item.id);
    }

    // 引用了变更文件中符号的其他符号
    if (item.references) {
      for (const ref of item.references) {
        // 如果引用的目标在变更文件中
        for (const changedItem of items) {
          if (changedFiles.has(changedItem.file) && changedItem.name === ref) {
            affected.add(item.id);
          }
        }
      }
    }
  }

  return affected;
}

// =============================================================================
// 缓存清理 (11.5)
// =============================================================================

export function clearCache(projectPath: string): boolean {
  const cachePath = getCacheFilePath(projectPath);

  if (!existsSync(cachePath)) {
    return false;
  }

  try {
    unlinkSync(cachePath);
    return true;
  } catch {
    return false;
  }
}

// =============================================================================
// 缓存 Git 历史转换
// =============================================================================

export function tracesToRecord(traces: Map<string, GitTraceItem>): Record<string, GitTraceItem> {
  const record: Record<string, GitTraceItem> = {};
  for (const [key, value] of traces) {
    record[key] = value;
  }
  return record;
}

export function recordToTraces(record: Record<string, GitTraceItem>): Map<string, GitTraceItem> {
  const traces = new Map<string, GitTraceItem>();
  for (const [key, value] of Object.entries(record)) {
    traces.set(key, value);
  }
  return traces;
}
