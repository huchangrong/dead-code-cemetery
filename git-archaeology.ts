import { execSync, spawn } from 'node:child_process';
import type { DeadCodeItem } from './js-ts-scanner.js';

// =============================================================================
// Phase 2 类型定义
// =============================================================================

export interface GitTraceItem {
  id: string;
  author: string;
  createdAt: string;
  creationCommit: string;
  creationMessage: string;
  diedAt: string | null;
  deathCommit: string | null;
  deathMessage: string | null;
  lifespanDays: number;
  keyModifications: KeyModification[];
  isRenamed: boolean;
  renamedTo: string | null;
  traceStatus: 'ok' | 'git_unavailable' | 'trace_failed' | 'not_in_git' | 'early_than_range';
}

export interface KeyModification {
  commit: string;
  date: string;
  author: string;
  message: string;
  linesChanged: number;
}

export interface Phase2Result {
  traces: Map<string, GitTraceItem>;
  warnings: string[];
  errors: string[];
  isGitRepo: boolean;
}

interface GitCommitInfo {
  hash: string;
  author: string;
  date: string;
  message: string;
}

// =============================================================================
// 常量
// =============================================================================

const MAX_CONCURRENT = 5;
const GIT_COMMAND_TIMEOUT = 30000; // 30 seconds
const TASK_START_INTERVAL = 100; // 100ms between task starts
const LARGE_REPO_COMMIT_THRESHOLD = 10000;
const LARGE_REPO_YEARS_LIMIT = 2;
const MAX_KEY_MODIFICATIONS = 5;

// Keywords that indicate significant modifications
const SIGNIFICANT_KEYWORDS = [
  'refactor', 'rewrite', '重构', '重写',
  'fix', 'bug', '修复', 'bugfix',
  'feature', 'feat', '功能', '特性',
  'breaking', 'deprecated', '废弃',
  'remove', 'delete', '删除', '移除',
  'migrate', 'migration', '迁移',
];

// =============================================================================
// Git 仓库检测 (3.1)
// =============================================================================

export function isGitRepository(projectPath: string): boolean {
  try {
    execSync('git rev-parse --is-inside-work-tree', {
      cwd: projectPath,
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return true;
  } catch {
    return false;
  }
}

function getCommitCount(projectPath: string): number {
  try {
    const output = execSync('git rev-list --count HEAD', {
      cwd: projectPath,
      encoding: 'utf-8',
      timeout: 10000,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
    return parseInt(output, 10) || 0;
  } catch {
    return 0;
  }
}

// =============================================================================
// Git 命令执行工具 (3.11, 3.14)
// =============================================================================

function runGitCommand(
  command: string,
  cwd: string,
  timeout: number = GIT_COMMAND_TIMEOUT
): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts = command.split(/\s+/);
    const proc = spawn(parts[0], parts.slice(1), {
      cwd,
      timeout,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: true,
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data: Buffer) => {
      stdout += data.toString();
    });

    proc.stderr.on('data', (data: Buffer) => {
      stderr += data.toString();
    });

    const timer = setTimeout(() => {
      proc.kill('SIGTERM');
      reject(new Error(`Git command timed out after ${timeout}ms: ${command}`));
    }, timeout);

    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout.trim());
      } else {
        reject(new Error(`Git command failed (code ${code}): ${command}\n${stderr}`));
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Git command error: ${command} - ${err.message}`));
    });
  });
}

// =============================================================================
// 信号量控制并发 (3.11)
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
// 解析 Git log 输出
// =============================================================================

function parseGitLogEntry(output: string): GitCommitInfo | null {
  if (!output) return null;

  const lines = output.split('\n').filter((l) => l.trim());
  if (lines.length === 0) return null;

  // Format: hash|author|date|message (first line of commit message)
  const parts = lines[0].split('|');
  if (parts.length < 4) return null;

  return {
    hash: parts[0].trim(),
    author: parts[1].trim(),
    date: parts[2].trim(),
    message: parts.slice(3).join('|').trim(),
  };
}

function parseGitLogEntries(output: string): GitCommitInfo[] {
  if (!output) return [];

  const entries: GitCommitInfo[] = [];
  // Each entry is separated by a blank line or by the hash pattern
  const lines = output.split('\n');

  let current: string[] = [];
  for (const line of lines) {
    if (line.match(/^[0-9a-f]{7,40}\|/)) {
      if (current.length > 0) {
        const entry = parseGitLogEntry(current.join('\n'));
        if (entry) entries.push(entry);
      }
      current = [line];
    } else if (line.trim()) {
      current.push(line);
    }
  }
  if (current.length > 0) {
    const entry = parseGitLogEntry(current.join('\n'));
    if (entry) entries.push(entry);
  }

  return entries;
}

// =============================================================================
// 函数级别历史追溯 (3.2)
// =============================================================================

async function traceFunctionHistory(
  projectPath: string,
  item: DeadCodeItem,
  largeRepoLimit?: string
): Promise<GitTraceItem> {
  const symbolName = item.name;
  const filePath = item.file;

  try {
    // Use git log -S to find commits that added/removed the symbol
    let command = `git log -S "${symbolName}" --format="%H|%an|%ai|%s" --source --all`;
    if (largeRepoLimit) {
      command += ` --since="${largeRepoLimit}"`;
    }
    command += ` -- "${filePath}"`;

    const output = await runGitCommand(command, projectPath);
    const entries = parseGitLogEntries(output);

    if (entries.length === 0) {
      // Try without file path restriction for renamed files
      let broadCommand = `git log -S "${symbolName}" --format="%H|%an|%ai|%s" --source --all`;
      if (largeRepoLimit) {
        broadCommand += ` --since="${largeRepoLimit}"`;
      }
      const broadOutput = await runGitCommand(broadCommand, projectPath);
      const broadEntries = parseGitLogEntries(broadOutput);

      if (broadEntries.length === 0) {
        return createUnknownTrace(item, 'not_in_git');
      }

      return await buildTraceFromEntries(item, broadEntries, projectPath, largeRepoLimit);
    }

    return await buildTraceFromEntries(item, entries, projectPath, largeRepoLimit);
  } catch (error) {
    return createFailedTrace(item, String(error));
  }
}

// =============================================================================
// 文件级别历史追溯 (3.3)
// =============================================================================

async function traceFileHistory(
  projectPath: string,
  item: DeadCodeItem,
  largeRepoLimit?: string
): Promise<GitTraceItem> {
  const filePath = item.file;

  try {
    let command = `git log --follow --format="%H|%an|%ai|%s" -- "${filePath}"`;
    if (largeRepoLimit) {
      command += ` --since="${largeRepoLimit}"`;
    }

    const output = await runGitCommand(command, projectPath);
    const entries = parseGitLogEntries(output);

    if (entries.length === 0) {
      return createUnknownTrace(item, 'not_in_git');
    }

    // Check for renames
    let renameCommand = `git log --follow --diff-filter=R --format="%H|%s" --name-status -- "${filePath}"`;
    if (largeRepoLimit) {
      renameCommand += ` --since="${largeRepoLimit}"`;
    }

    let isRenamed = false;
    let renamedTo: string | null = null;
    try {
      const renameOutput = await runGitCommand(renameCommand, projectPath);
      if (renameOutput.includes('\tR')) {
        isRenamed = true;
        const renameLines = renameOutput.split('\n');
        for (const line of renameLines) {
          if (line.startsWith('R')) {
            const parts = line.split('\t');
            if (parts.length >= 3) {
              renamedTo = parts[2];
            }
          }
        }
      }
    } catch {
      // rename detection failed, continue without it
    }

    const trace = await buildTraceFromEntries(item, entries, projectPath, largeRepoLimit);
    trace.isRenamed = isRenamed;
    trace.renamedTo = renamedTo;

    return trace;
  } catch (error) {
    return createFailedTrace(item, String(error));
  }
}

// =============================================================================
// 变量/常量级别历史追溯 (3.4)
// =============================================================================

async function traceVariableHistory(
  projectPath: string,
  item: DeadCodeItem,
  largeRepoLimit?: string
): Promise<GitTraceItem> {
  const symbolName = item.name;
  const filePath = item.file;

  try {
    // For short variable names, add file path constraint
    const needsFileConstraint = symbolName.length <= 2;

    let command = `git log -S "${symbolName}" --format="%H|%an|%ai|%s" --source --all`;
    if (largeRepoLimit) {
      command += ` --since="${largeRepoLimit}"`;
    }
    if (needsFileConstraint) {
      command += ` -- "${filePath}"`;
    }

    const output = await runGitCommand(command, projectPath);
    const entries = parseGitLogEntries(output);

    if (entries.length === 0) {
      return createUnknownTrace(item, 'not_in_git');
    }

    return await buildTraceFromEntries(item, entries, projectPath, largeRepoLimit);
  } catch (error) {
    return createFailedTrace(item, String(error));
  }
}

// =============================================================================
// 废弃配置历史追溯 (3.5)
// =============================================================================

async function traceDeprecatedConfigHistory(
  projectPath: string,
  item: DeadCodeItem,
  largeRepoLimit?: string
): Promise<GitTraceItem> {
  const configKey = item.name;
  const configFilePath = item.file;

  try {
    let command = `git log -S "${configKey}" --format="%H|%an|%ai|%s" -- "${configFilePath}"`;
    if (largeRepoLimit) {
      command += ` --since="${largeRepoLimit}"`;
    }

    const output = await runGitCommand(command, projectPath);
    const entries = parseGitLogEntries(output);

    if (entries.length === 0) {
      return createUnknownTrace(item, 'not_in_git');
    }

    return await buildTraceFromEntries(item, entries, projectPath, largeRepoLimit);
  } catch (error) {
    return createFailedTrace(item, String(error));
  }
}

// =============================================================================
// 死分支历史追溯 (3.6)
// =============================================================================

async function traceDeadBranchHistory(
  projectPath: string,
  item: DeadCodeItem,
  largeRepoLimit?: string
): Promise<GitTraceItem> {
  const conditionExpr = item.name;
  const filePath = item.file;

  try {
    let command = `git log -S "${conditionExpr}" --format="%H|%an|%ai|%s" -- "${filePath}"`;
    if (largeRepoLimit) {
      command += ` --since="${largeRepoLimit}"`;
    }

    const output = await runGitCommand(command, projectPath);
    const entries = parseGitLogEntries(output);

    if (entries.length === 0) {
      return createUnknownTrace(item, 'not_in_git');
    }

    return await buildTraceFromEntries(item, entries, projectPath, largeRepoLimit);
  } catch (error) {
    return createFailedTrace(item, String(error));
  }
}

// =============================================================================
// 信息提取与构建 (3.7)
// =============================================================================

async function buildTraceFromEntries(
  item: DeadCodeItem,
  entries: GitCommitInfo[],
  projectPath: string,
  largeRepoLimit?: string
): Promise<GitTraceItem> {
  // Sort by date ascending
  const sorted = [...entries].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  const earliest = sorted[0];

  // Check if earliest is before the limit range
  let traceStatus: GitTraceItem['traceStatus'] = 'ok';
  if (largeRepoLimit) {
    const limitDate = new Date(largeRepoLimit);
    const earliestDate = new Date(earliest.date);
    if (!isNaN(limitDate.getTime()) && !isNaN(earliestDate.getTime())) {
      if (earliestDate < limitDate) {
        traceStatus = 'early_than_range';
      }
    }
  }

  // Determine death time (3.9)
  const deathInfo = await determineDeathTime(item, entries, projectPath);

  // Filter key modifications (3.8)
  const keyMods = filterKeyModifications(entries, item);

  // Tombstone mason attribution (3.10)
  const tombstoneMason = findTombstoneMason(item, entries, projectPath);

  const creationDate = new Date(earliest.date);
  const deathDate = deathInfo.diedAt ? new Date(deathInfo.diedAt) : null;

  let lifespanDays = 0;
  if (deathDate) {
    lifespanDays = Math.max(
      0,
      Math.floor((deathDate.getTime() - creationDate.getTime()) / (1000 * 60 * 60 * 24))
    );
  } else {
    // Still alive or death unknown
    lifespanDays = Math.max(
      0,
      Math.floor((Date.now() - creationDate.getTime()) / (1000 * 60 * 60 * 24))
    );
  }

  return {
    id: item.id,
    author: tombstoneMason || earliest.author,
    createdAt: earliest.date,
    creationCommit: earliest.hash,
    creationMessage: earliest.message,
    diedAt: deathInfo.diedAt,
    deathCommit: deathInfo.deathCommit,
    deathMessage: deathInfo.deathMessage,
    lifespanDays,
    keyModifications: keyMods,
    isRenamed: false,
    renamedTo: null,
    traceStatus,
  };
}

// =============================================================================
// 关键修改记录筛选 (3.8)
// =============================================================================

function filterKeyModifications(
  entries: GitCommitInfo[],
  item: DeadCodeItem
): KeyModification[] {
  const mods: KeyModification[] = [];

  for (const entry of entries) {
    let isSignificant = false;
    let linesChanged = 0;

    // Check keyword significance
    const msgLower = entry.message.toLowerCase();
    for (const keyword of SIGNIFICANT_KEYWORDS) {
      if (msgLower.includes(keyword.toLowerCase())) {
        isSignificant = true;
        break;
      }
    }

    // We estimate significance from the commit message;
    // line ratio check would require additional git diff calls which is expensive.
    // We keep the keyword-based check as the primary filter.

    if (isSignificant) {
      mods.push({
        commit: entry.hash,
        date: entry.date,
        author: entry.author,
        message: entry.message,
        linesChanged,
      });
    }
  }

  // Sort by date descending (most recent first) and limit
  mods.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  return mods.slice(0, MAX_KEY_MODIFICATIONS);
}

// =============================================================================
// 死亡时间判定 (3.9)
// =============================================================================

async function determineDeathTime(
  item: DeadCodeItem,
  entries: GitCommitInfo[],
  projectPath: string
): Promise<{ diedAt: string | null; deathCommit: string | null; deathMessage: string | null }> {
  // For items with lifespan 0 (born dead), mark as such
  if (item.confidence === 'high' && item.type !== 'dead_branch' && item.type !== 'deprecated_config') {
    // Try to find when the symbol was removed
    try {
      const output = await runGitCommand(
        `git log -S "${item.name}" --format="%H|%an|%ai|%s" --diff-filter=D -- "${item.file}"`,
        projectPath
      );

      if (output) {
        const deathEntries = parseGitLogEntries(output);
        if (deathEntries.length > 0) {
          // The most recent deletion commit
          const sorted = [...deathEntries].sort(
            (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
          );
          const death = sorted[0];

          // If creation and death are on the same day, mark as "born dead"
          const creationDate = entries[0]?.date;
          if (creationDate) {
            const cDate = new Date(creationDate).toDateString();
            const dDate = new Date(death.date).toDateString();
            if (cDate === dDate) {
              return {
                diedAt: death.date,
                deathCommit: death.hash,
                deathMessage: `${death.message} (出生即死亡)`,
              };
            }
          }

          return {
            diedAt: death.date,
            deathCommit: death.hash,
            deathMessage: death.message,
          };
        }
      }
    } catch {
      // git log -S with --diff-filter=D failed
    }
  }

  // If no deletion found, use the last commit that touched the symbol as "death"
  if (entries.length > 1) {
    const latest = entries[entries.length - 1];
    return {
      diedAt: latest.date,
      deathCommit: latest.hash,
      deathMessage: latest.message,
    };
  }

  // Symbol was only seen once — "born dead" (never referenced)
  if (entries.length === 1) {
    return {
      diedAt: entries[0].date,
      deathCommit: entries[0].hash,
      deathMessage: '出生即死亡 — 从未被引用',
    };
  }

  return { diedAt: null, deathCommit: null, deathMessage: null };
}

// =============================================================================
// 墓碑匠归属逻辑 (3.10)
// =============================================================================

function findTombstoneMason(
  item: DeadCodeItem,
  entries: GitCommitInfo[],
  projectPath: string
): string | null {
  if (entries.length === 0) return null;

  // Primary: find the earliest commit author via git log -S
  const sorted = [...entries].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  // The earliest commit author is the tombstone mason
  const primaryAuthor = sorted[0].author;
  if (primaryAuthor) return primaryAuthor;

  // Fallback: git blame
  try {
    const output = execSync(
      `git blame --line-porcelain -L ${item.startLine},${item.endLine} -- "${item.file}"`,
      {
        cwd: projectPath,
        encoding: 'utf-8',
        timeout: GIT_COMMAND_TIMEOUT,
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    ).trim();

    const authorCounts = new Map<string, number>();
    const authorPattern = /^author\s+(.+)$/;

    for (const line of output.split('\n')) {
      const match = line.match(authorPattern);
      if (match) {
        const author = match[1];
        authorCounts.set(author, (authorCounts.get(author) || 0) + 1);
      }
    }

    let maxAuthor = '';
    let maxCount = 0;
    for (const [author, count] of authorCounts) {
      if (count > maxCount) {
        maxCount = count;
        maxAuthor = author;
      }
    }

    return maxAuthor || null;
  } catch {
    return primaryAuthor || null;
  }
}

// =============================================================================
// 辅助函数
// =============================================================================

function createUnknownTrace(item: DeadCodeItem, status: GitTraceItem['traceStatus']): GitTraceItem {
  return {
    id: item.id,
    author: '未知',
    createdAt: '未知',
    creationCommit: '未知',
    creationMessage: '未知',
    diedAt: null,
    deathCommit: null,
    deathMessage: null,
    lifespanDays: 0,
    keyModifications: [],
    isRenamed: false,
    renamedTo: null,
    traceStatus: status,
  };
}

function createFailedTrace(item: DeadCodeItem, errorMsg: string): GitTraceItem {
  return {
    id: item.id,
    author: '未知',
    createdAt: '未知',
    creationCommit: '未知',
    creationMessage: `Git 追溯失败: ${errorMsg}`,
    diedAt: null,
    deathCommit: null,
    deathMessage: null,
    lifespanDays: 0,
    keyModifications: [],
    isRenamed: false,
    renamedTo: null,
    traceStatus: 'trace_failed',
  };
}

// =============================================================================
// 并发调度器 (3.11)
// =============================================================================

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  maxConcurrent: number = MAX_CONCURRENT,
  intervalMs: number = TASK_START_INTERVAL
): Promise<T[]> {
  const semaphore = new Semaphore(maxConcurrent);
  const results: T[] = [];

  const wrappedTasks = tasks.map(async (task, index) => {
    // Stagger task starts
    await new Promise((resolve) => setTimeout(resolve, index * intervalMs));

    await semaphore.acquire();
    try {
      const result = await task();
      results.push(result);
      return result;
    } finally {
      semaphore.release();
    }
  });

  await Promise.all(wrappedTasks);
  return results;
}

// =============================================================================
// Phase 2 主入口
// =============================================================================

export async function runPhase2(
  projectPath: string,
  phase1Items: DeadCodeItem[],
  since?: string
): Promise<Phase2Result> {
  const warnings: string[] = [];
  const errors: string[] = [];
  const traces = new Map<string, GitTraceItem>();

  // 3.1: Git repo detection
  const isGit = isGitRepository(projectPath);

  if (!isGit) {
    warnings.push('当前项目不是 Git 仓库，跳过 Phase 2 Git 考古');
    // 3.13: Non-git fallback — return unknown traces for all items
    for (const item of phase1Items) {
      traces.set(item.id, createUnknownTrace(item, 'git_unavailable'));
    }
    return { traces, warnings, errors, isGitRepo: false };
  }

  // 3.12: Large repo performance protection
  let largeRepoLimit: string | undefined;
  const commitCount = getCommitCount(projectPath);
  if (commitCount > LARGE_REPO_COMMIT_THRESHOLD) {
    const limitDate = new Date();
    limitDate.setFullYear(limitDate.getFullYear() - LARGE_REPO_YEARS_LIMIT);
    largeRepoLimit = limitDate.toISOString().split('T')[0];
    warnings.push(
      `仓库提交数 ${commitCount} 超过 ${LARGE_REPO_COMMIT_THRESHOLD}，Git 追溯限制为最近 ${LARGE_REPO_YEARS_LIMIT} 年（${largeRepoLimit}）`
    );
  }

  // Build trace tasks
  const traceTasks = phase1Items.map((item) => {
    return async (): Promise<GitTraceItem> => {
      try {
        switch (item.type) {
          case 'unused_function':
            return await traceFunctionHistory(projectPath, item, largeRepoLimit);
          case 'unused_file':
            return await traceFileHistory(projectPath, item, largeRepoLimit);
          case 'unused_variable':
            return await traceVariableHistory(projectPath, item, largeRepoLimit);
          case 'deprecated_config':
            return await traceDeprecatedConfigHistory(projectPath, item, largeRepoLimit);
          case 'dead_branch':
            return await traceDeadBranchHistory(projectPath, item, largeRepoLimit);
          default:
            return await traceFunctionHistory(projectPath, item, largeRepoLimit);
        }
      } catch (error) {
        // 3.14: Git command failure — skip item, don't abort
        errors.push(`Git 追溯失败 [${item.id}] ${item.name}: ${error}`);
        return createFailedTrace(item, String(error));
      }
    };
  });

  // 3.11: Run with concurrency control
  console.error(`[Phase 2] 开始 Git 考古，共 ${phase1Items.length} 项...`);
  const results = await runWithConcurrency(traceTasks, MAX_CONCURRENT, TASK_START_INTERVAL);

  for (const trace of results) {
    traces.set(trace.id, trace);
  }

  console.error(`[Phase 2] Git 考古完成，成功 ${results.filter(r => r.traceStatus === 'ok').length}/${results.length} 项`);

  return { traces, warnings, errors, isGitRepo: true };
}
