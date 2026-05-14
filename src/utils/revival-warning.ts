import { execSync, spawn } from 'node:child_process';
import type { DeadCodeItem } from '../scanners/js-ts-scanner.js';
import type { GitTraceItem } from '../git/git-archaeology.js';

// =============================================================================
// 类型定义
// =============================================================================

export interface RevivalWarning {
  detected: boolean;
  reason?: 'symbol_reappeared' | 'new_reference' | 'recently_modified';
  recentCommit?: string;
  recentDate?: string;
  recentAuthor?: string;
  recentMessage?: string;
}

export interface RevivalResult {
  itemId: string;
  itemName: string;
  warning: RevivalWarning;
}

export interface RevivalConfig {
  /** 复活检测时间范围，默认 3 个月 */
  period: string;
}

// =============================================================================
// 常量
// =============================================================================

const DEFAULT_REVIVAL_PERIOD = '3 months ago';
const GIT_COMMAND_TIMEOUT = 15000;

// =============================================================================
// 时间范围解析 (16.4)
// =============================================================================

/**
 * 解析 --revival-period 参数
 * 支持: days, weeks, months, years
 * 例如: "6months", "3months", "2weeks", "1year"
 */
export function parseRevivalPeriod(input?: string): string {
  if (!input) return DEFAULT_REVIVAL_PERIOD;

  const match = input.match(/^(\d+)\s*(day|days|week|weeks|month|months|year|years)$/i);
  if (!match) {
    console.error(`[警告] 无效的 --revival-period 参数: ${input}，使用默认值 3 个月`);
    return DEFAULT_REVIVAL_PERIOD;
  }

  const num = parseInt(match[1], 10);
  const unit = match[2].toLowerCase();

  if (unit.startsWith('day')) return `${num} days ago`;
  if (unit.startsWith('week')) return `${num} weeks ago`;
  if (unit.startsWith('month')) return `${num} months ago`;
  if (unit.startsWith('year')) return `${num} years ago`;

  return DEFAULT_REVIVAL_PERIOD;
}

// =============================================================================
// Git 命令执行
// =============================================================================

function runGitCommandSafe(
  command: string,
  cwd: string,
  timeout: number = GIT_COMMAND_TIMEOUT
): string | null {
  try {
    return execSync(command, {
      cwd,
      encoding: 'utf-8',
      timeout,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return null;
  }
}

// =============================================================================
// 复活预警检测 (16.1)
// =============================================================================

/**
 * 检测单条死代码是否有复活迹象
 * 通过 `git log -S` 检查最近是否有新增引用
 */
export function detectRevival(
  item: DeadCodeItem,
  projectPath: string,
  period: string
): RevivalWarning {
  const symbolName = item.name;
  const filePath = item.file;

  // 检查符号在最近期间是否有新增出现
  const command = `git log -S "${symbolName}" --since="${period}" --format="%H|%an|%ai|%s" -- "${filePath}"`;
  const output = runGitCommandSafe(command, projectPath);

  if (!output || output.length === 0) {
    return { detected: false };
  }

  // 解析最近的 commit
  const lines = output.split('\n').filter((l) => l.trim());
  if (lines.length === 0) {
    return { detected: false };
  }

  const latestLine = lines[0];
  const parts = latestLine.split('|');
  if (parts.length < 4) {
    return { detected: false };
  }

  const commit = parts[0].trim();
  const author = parts[1].trim();
  const date = parts[2].trim();
  const message = parts.slice(3).join('|').trim();

  // 判断复活原因
  let reason: RevivalWarning['reason'] = 'symbol_reappeared';

  // 如果 commit message 包含关键词，可能是回归
  const msgLower = message.toLowerCase();
  if (msgLower.includes('revert') || msgLower.includes('regression') || msgLower.includes('回归')) {
    reason = 'new_reference';
  } else if (msgLower.includes('fix') || msgLower.includes('add back') || msgLower.includes('restore')) {
    reason = 'recently_modified';
  }

  return {
    detected: true,
    reason,
    recentCommit: commit.slice(0, 8),
    recentDate: date.split('T')[0] || date.split(' ')[0],
    recentAuthor: author,
    recentMessage: message.slice(0, 100),
  };
}

// =============================================================================
// 批量复活预警检测
// =============================================================================

/**
 * 对所有死代码项执行复活预警检测
 * 使用与 Phase 2 相同的并发控制策略
 */
export async function detectRevivals(
  items: DeadCodeItem[],
  projectPath: string,
  config: RevivalConfig
): Promise<RevivalResult[]> {
  const results: RevivalResult[] = [];
  const period = parseRevivalPeriod(config.period);

  console.error(`[复活预警] 检测时间范围: ${period}`);

  // 并发检测，最多 5 个
  const semaphore = new RevivalSemaphore(5);
  const promises = items.map(async (item, index) => {
    // 间隔 100ms 启动
    await delay(index * 100);

    await semaphore.acquire();
    try {
      const warning = detectRevival(item, projectPath, period);
      if (warning.detected) {
        results.push({
          itemId: item.id,
          itemName: item.name,
          warning,
        });
      }
    } finally {
      semaphore.release();
    }
  });

  await Promise.all(promises);

  console.error(`[复活预警] 检测完成，发现 ${results.length} 个疑似回归项`);

  return results;
}

// =============================================================================
// 复活预警报告章节生成 (16.3)
// =============================================================================

/**
 * 生成 "⚡ 疑似回归" 报告章节（Markdown 格式）
 */
export function generateRevivalReportSection(
  revivalResults: RevivalResult[],
  items: DeadCodeItem[]
): string {
  if (revivalResults.length === 0) return '';

  const lines: string[] = [];

  lines.push('## ⚡ 疑似回归');
  lines.push('');
  lines.push('> 以下死代码近期有新增引用，删除前请确认是否为回归需求');
  lines.push('');

  for (const result of revivalResults) {
    const item = items.find((i) => i.id === result.itemId);
    const { warning } = result;

    lines.push(`### ${result.itemName}`);
    lines.push('');
    if (item) {
      lines.push(`- **文件**: ${item.file}:${item.startLine}-${item.endLine}`);
    }
    lines.push(`- **检测原因**: ${getRevivalReasonDisplay(warning.reason)}`);
    if (warning.recentCommit) {
      lines.push(`- **最近引用 commit**: \`${warning.recentCommit}\``);
    }
    if (warning.recentDate) {
      lines.push(`- **最近引用日期**: ${warning.recentDate}`);
    }
    if (warning.recentAuthor) {
      lines.push(`- **最近引用作者**: ${warning.recentAuthor}`);
    }
    if (warning.recentMessage) {
      lines.push(`- **commit 信息**: ${warning.recentMessage}`);
    }
    lines.push('');
    lines.push('> ⚠️ 此代码近期有新增引用，删除前请确认是否为回归需求');
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * 生成复活预警的 HTML 片段
 */
export function generateRevivalHtmlSection(revivalResults: RevivalResult[]): string {
  if (revivalResults.length === 0) return '';

  const cards = revivalResults.map((result) => {
    const { warning } = result;
    return `
    <div class="tombstone" style="border-left-color: #ff9800;">
      <div class="name">⚡ ${escapeHtml(result.itemName)}</div>
      <div class="meta">
        检测原因: ${getRevivalReasonDisplay(warning.reason)}
        ${warning.recentCommit ? ` | 最近 commit: ${warning.recentCommit}` : ''}
        ${warning.recentDate ? ` | 日期: ${warning.recentDate}` : ''}
        ${warning.recentAuthor ? ` | 作者: ${escapeHtml(warning.recentAuthor)}` : ''}
      </div>
      ${warning.recentMessage ? `<div class="meta">commit: ${escapeHtml(warning.recentMessage)}</div>` : ''}
      <div class="epitaph warning-text">⚠️ 此代码近期有新增引用，删除前请确认是否为回归需求</div>
    </div>`;
  }).join('');

  return `
  <h2 style="color: #ff9800;">⚡ 疑似回归</h2>
  <p style="color: #888;">以下死代码近期有新增引用，删除前请确认是否为回归需求</p>
  ${cards}`;
}

// =============================================================================
// 辅助函数
// =============================================================================

function getRevivalReasonDisplay(reason?: string): string {
  switch (reason) {
    case 'symbol_reappeared':
      return '符号重新出现';
    case 'new_reference':
      return '新增引用';
    case 'recently_modified':
      return '近期修改';
    default:
      return '未知原因';
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class RevivalSemaphore {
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
