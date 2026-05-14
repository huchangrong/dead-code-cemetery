import { writeFileSync } from 'node:fs';
import type { ScanResult } from '../main-scanner.js';
import type { Phase2Result, GitTraceItem } from '../git/git-archaeology.js';
import type {
  Phase3Result,
  EpitaphEntry,
} from './epitaph-generator.js';
import { getConfidenceReasonDisplay } from './epitaph-generator.js';

// =============================================================================
// Types
// =============================================================================

export type OutputFormat = 'markdown' | 'html';

// =============================================================================
// Constants
// =============================================================================

const TYPE_DISPLAY_NAMES: Record<string, string> = {
  unused_function: '未使用函数',
  unused_variable: '未使用变量',
  unused_file: '未使用文件',
  dead_branch: '死分支',
  deprecated_config: '废弃配置',
};

const TRACE_STATUS_DISPLAY: Record<string, string> = {
  ok: '追溯成功',
  git_unavailable: 'Git 不可用',
  trace_failed: '追溯失败',
  not_in_git: 'Git 中未找到',
  early_than_range: '早于追溯范围',
};

// =============================================================================
// Progress Feedback (SubTask 5.5)
// =============================================================================

export function reportProgress(phase: number, total: number, current: number, message: string): void {
  const percent = Math.round((current / total) * 100);
  const bar = '█'.repeat(Math.floor(percent / 5)) + '░'.repeat(20 - Math.floor(percent / 5));
  process.stderr.write(`\r[Phase ${phase}] ${bar} ${percent}% ${message}`);
  if (current >= total) {
    process.stderr.write('\n');
  }
}

export function reportPhaseStart(phase: number, description: string): void {
  process.stderr.write(`\n[Phase ${phase}] ${description}\n`);
}

// =============================================================================
// Output Path Handling (SubTask 5.4)
// =============================================================================

export function outputReport(content: string, outputPath?: string): void {
  if (outputPath) {
    writeFileSync(outputPath, content, 'utf-8');
    process.stderr.write(`[报告] 已写入文件: ${outputPath}\n`);
  } else {
    console.log(content);
  }
}

// =============================================================================
// Utility Functions
// =============================================================================

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(dateStr: string | null): string {
  if (!dateStr) return '未知';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toISOString().split('T')[0];
  } catch {
    return dateStr;
  }
}

function getTypeDisplayName(type: string): string {
  return TYPE_DISPLAY_NAMES[type] || type;
}

function getTraceStatusDisplay(status: string): string {
  return TRACE_STATUS_DISPLAY[status] || status;
}

// =============================================================================
// SVG Chart Generation (SubTask 5.3)
// =============================================================================

function generatePieChart(data: Record<string, number>, width: number = 300, height: number = 300): string {
  const entries = Object.entries(data).filter(([, v]) => v > 0);
  if (entries.length === 0) {
    return '<svg width="300" height="40" xmlns="http://www.w3.org/2000/svg"><text x="150" y="25" text-anchor="middle" fill="#888" font-size="14">暂无数据</text></svg>';
  }

  const total = entries.reduce((sum, [, v]) => sum + v, 0);
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) / 2 - 40;

  const colors = ['#e94560', '#f57c00', '#4caf50', '#2196f3', '#9c27b0', '#00bcd4', '#ff5722'];
  let currentAngle = -Math.PI / 2;

  const paths: string[] = [];
  const legends: string[] = [];
  let legendY = 20;

  entries.forEach(([label, value], index) => {
    const sliceAngle = (value / total) * 2 * Math.PI;
    const x1 = cx + radius * Math.cos(currentAngle);
    const y1 = cy + radius * Math.sin(currentAngle);
    const x2 = cx + radius * Math.cos(currentAngle + sliceAngle);
    const y2 = cy + radius * Math.sin(currentAngle + sliceAngle);
    const largeArc = sliceAngle > Math.PI ? 1 : 0;

    const color = colors[index % colors.length];
    const displayName = getTypeDisplayName(label);
    const percent = Math.round((value / total) * 100);

    paths.push(
      `<path d="M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z" fill="${color}" stroke="#1a1a2e" stroke-width="2">` +
      `<title>${displayName}: ${value} (${percent}%)</title></path>`
    );

    const midAngle = currentAngle + sliceAngle / 2;
    const labelRadius = radius * 0.65;
    const lx = cx + labelRadius * Math.cos(midAngle);
    const ly = cy + labelRadius * Math.sin(midAngle);
    if (sliceAngle > 0.3) {
      paths.push(`<text x="${lx}" y="${ly}" text-anchor="middle" dominant-baseline="middle" fill="white" font-size="12" font-weight="bold">${percent}%</text>`);
    }

    legends.push(
      `<rect x="${width - 130}" y="${legendY}" width="12" height="12" fill="${color}" rx="2"/>` +
      `<text x="${width - 112}" y="${legendY + 10}" fill="#c0c0c0" font-size="11">${displayName} (${value})</text>`
    );
    legendY += 20;

    currentAngle += sliceAngle;
  });

  const svgWidth = width + 60;
  return `<svg width="${svgWidth}" height="${Math.max(height, legendY + 20)}" xmlns="http://www.w3.org/2000/svg">
  <style>text { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }</style>
  ${paths.join('\n  ')}
  ${legends.join('\n  ')}
</svg>`;
}

function generateBarChart(
  traces: Map<string, GitTraceItem>,
  width: number = 500,
  height: number = 300
): string {
  const okTraces = [...traces.values()].filter((t) => t.traceStatus === 'ok' && t.lifespanDays > 0);

  if (okTraces.length === 0) {
    return '<svg width="300" height="40" xmlns="http://www.w3.org/2000/svg"><text x="150" y="25" text-anchor="middle" fill="#888" font-size="14">Git 历史不可用，无法生成存活时间分布图</text></svg>';
  }

  const buckets = [
    { label: '0-30天', min: 1, max: 30, count: 0, color: '#4caf50' },
    { label: '31-90天', min: 31, max: 90, count: 0, color: '#8bc34a' },
    { label: '91-180天', min: 91, max: 180, count: 0, color: '#ffeb3b' },
    { label: '181-365天', min: 181, max: 365, count: 0, color: '#ff9800' },
    { label: '1-2年', min: 366, max: 730, count: 0, color: '#f44336' },
    { label: '2年+', min: 731, max: Infinity, count: 0, color: '#9c27b0' },
  ];

  for (const trace of okTraces) {
    for (const bucket of buckets) {
      if (trace.lifespanDays >= bucket.min && trace.lifespanDays <= bucket.max) {
        bucket.count++;
        break;
      }
    }
  }

  const maxCount = Math.max(...buckets.map((b) => b.count), 1);
  const padding = { top: 20, right: 30, bottom: 60, left: 50 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const barWidth = chartWidth / buckets.length - 10;

  const bars = buckets.map((bucket, i) => {
    const barHeight = (bucket.count / maxCount) * chartHeight;
    const x = padding.left + i * (chartWidth / buckets.length) + 5;
    const y = padding.top + chartHeight - barHeight;

    return `<rect x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" fill="${bucket.color}" rx="3">
  <title>${bucket.label}: ${bucket.count} 项</title>
</rect>
<text x="${x + barWidth / 2}" y="${y - 5}" text-anchor="middle" fill="#c0c0c0" font-size="11">${bucket.count}</text>
<text x="${x + barWidth / 2}" y="${padding.top + chartHeight + 20}" text-anchor="middle" fill="#888" font-size="10" transform="rotate(-30 ${x + barWidth / 2} ${padding.top + chartHeight + 20})">${bucket.label}</text>`;
  });

  const yLabels = [0, Math.round(maxCount * 0.25), Math.round(maxCount * 0.5), Math.round(maxCount * 0.75), maxCount].map((v) => {
    const y = padding.top + chartHeight - (v / maxCount) * chartHeight;
    return `<text x="${padding.left - 10}" y="${y + 4}" text-anchor="end" fill="#888" font-size="10">${v}</text>
<line x1="${padding.left}" y1="${y}" x2="${width - padding.right}" y2="${y}" stroke="#333" stroke-dasharray="2,2"/>`;
  });

  return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <style>text { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }</style>
  <text x="${width / 2}" y="14" text-anchor="middle" fill="#a0a0a0" font-size="13">存活时间分布</text>
  ${yLabels.join('\n  ')}
  ${bars.join('\n  ')}
  <line x1="${padding.left}" y1="${padding.top}" x2="${padding.left}" y2="${padding.top + chartHeight}" stroke="#555" stroke-width="1"/>
  <line x1="${padding.left}" y1="${padding.top + chartHeight}" x2="${width - padding.right}" y2="${padding.top + chartHeight}" stroke="#555" stroke-width="1"/>
</svg>`;
}

function generateHeatmap(
  traces: Map<string, GitTraceItem>,
  entries: EpitaphEntry[],
  width: number = 500,
  height: number = 200
): string {
  const okTraces = [...traces.values()].filter((t) => t.traceStatus === 'ok');

  if (okTraces.length === 0) {
    return '<svg width="300" height="40" xmlns="http://www.w3.org/2000/svg"><text x="150" y="25" text-anchor="middle" fill="#888" font-size="14">Git 历史不可用，无法生成作者贡献热力图</text></svg>';
  }

  const authorData = new Map<string, Record<string, number>>();

  for (const trace of okTraces) {
    if (!trace.author || trace.author === '未知') continue;
    const entry = entries.find((e) => e.id === trace.id);
    if (!entry) continue;

    if (!authorData.has(trace.author)) {
      authorData.set(trace.author, {});
    }
    const data = authorData.get(trace.author)!;
    data[entry.type] = (data[entry.type] || 0) + 1;
  }

  if (authorData.size === 0) {
    return '<svg width="300" height="40" xmlns="http://www.w3.org/2000/svg"><text x="150" y="25" text-anchor="middle" fill="#888" font-size="14">暂无作者数据</text></svg>';
  }

  const sortedAuthors = [...authorData.entries()]
    .map(([name, types]) => ({
      name,
      types,
      total: Object.values(types).reduce((s, v) => s + v, 0),
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 8);

  const typeKeys = Object.keys(TYPE_DISPLAY_NAMES);
  const cellSize = 28;
  const labelWidth = 120;
  const headerHeight = 80;
  const gridWidth = typeKeys.length * cellSize;
  const gridHeight = sortedAuthors.length * cellSize;
  const svgWidth = labelWidth + gridWidth + 60;
  const svgHeight = headerHeight + gridHeight + 20;

  const maxCount = Math.max(
    ...sortedAuthors.flatMap((a) => Object.values(a.types)),
    1
  );

  const headers = typeKeys.map((type, i) => {
    const x = labelWidth + i * cellSize + cellSize / 2;
    const displayName = getTypeDisplayName(type);
    return `<text x="${x}" y="${headerHeight - 10}" text-anchor="start" fill="#888" font-size="10" transform="rotate(-45 ${x} ${headerHeight - 10})">${displayName}</text>`;
  });

  const authorLabels = sortedAuthors.map((author, i) => {
    const y = headerHeight + i * cellSize + cellSize / 2 + 4;
    const displayName = author.name.length > 14 ? author.name.slice(0, 14) + '...' : author.name;
    return `<text x="${labelWidth - 8}" y="${y}" text-anchor="end" fill="#c0c0c0" font-size="11">${escapeHtml(displayName)}</text>`;
  });

  const cells: string[] = [];
  sortedAuthors.forEach((author, row) => {
    typeKeys.forEach((type, col) => {
      const count = author.types[type] || 0;
      if (count === 0) return;

      const intensity = count / maxCount;
      const r = Math.round(233 * intensity);
      const g = Math.round(69 * (1 - intensity));
      const b = Math.round(96 * (1 - intensity * 0.5));
      const alpha = 0.3 + intensity * 0.7;

      const x = labelWidth + col * cellSize;
      const y = headerHeight + row * cellSize;

      cells.push(
        `<rect x="${x}" y="${y}" width="${cellSize - 2}" height="${cellSize - 2}" fill="rgba(${r},${g},${b},${alpha})" rx="3">` +
        `<title>${author.name}: ${getTypeDisplayName(type)} × ${count}</title></rect>` +
        `<text x="${x + cellSize / 2 - 1}" y="${y + cellSize / 2 + 4}" text-anchor="middle" fill="white" font-size="11" font-weight="bold">${count}</text>`
      );
    });
  });

  return `<svg width="${svgWidth}" height="${svgHeight}" xmlns="http://www.w3.org/2000/svg">
  <style>text { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }</style>
  <text x="${svgWidth / 2}" y="14" text-anchor="middle" fill="#a0a0a0" font-size="13">作者贡献热力图</text>
  ${headers.join('\n  ')}
  ${authorLabels.join('\n  ')}
  ${cells.join('\n  ')}
</svg>`;
}

// =============================================================================
// Markdown Report with Phase 3 (SubTask 5.1)
// =============================================================================

export function generateMarkdownReport(
  result: ScanResult,
  phase2: Phase2Result,
  phase3: Phase3Result
): string {
  const lines: string[] = [];
  const { entries, cleanup, stats, isSimplified } = phase3;

  lines.push('# 死代码墓地报告');
  lines.push('');

  // Summary
  lines.push('## 墓地统计摘要');
  lines.push('');
  lines.push(`- **死代码总数**: ${stats.totalItems}`);
  lines.push(`- **总行数**: ${stats.totalLines}`);
  lines.push(`- **高置信度**: ${stats.byConfidence.high}`);
  lines.push(`- **中置信度**: ${stats.byConfidence.medium}`);
  if (Object.keys(stats.byConfidence.mediumReasons).length > 0) {
    for (const [reason, count] of Object.entries(stats.byConfidence.mediumReasons)) {
      lines.push(`  - ${getConfidenceReasonDisplay(reason)}: ${count}`);
    }
  }
  lines.push(`- **检测到的语言**: ${result.summary.languagesDetected.join(', ') || '无'}`);

  if (stats.longestLived) {
    lines.push(`- **最长寿**: ${stats.longestLived.name}（${stats.longestLived.days} 天）`);
  }
  if (stats.shortestLived) {
    lines.push(`- **最短命**: ${stats.shortestLived.name}（${stats.shortestLived.days} 天）`);
  }
  if (stats.topMasons.length > 0) {
    lines.push(`- **最高产墓碑匠**: ${stats.topMasons.map(m => `${m.name} (${m.count} 项)`).join('、')}`);
  }

  // Type distribution
  lines.push('');
  lines.push('### 死代码类型分布');
  lines.push('');
  for (const [type, count] of Object.entries(stats.typeDistribution)) {
    const bar = '█'.repeat(Math.ceil((count / Math.max(stats.totalItems, 1)) * 20));
    lines.push(`- ${getTypeDisplayName(type)}: ${bar} ${count} (${Math.round((count / Math.max(stats.totalItems, 1)) * 100)}%)`);
  }

  // Cemetery inventory
  if (entries.length > 0) {
    lines.push('');
    lines.push('## 墓地清单');
    lines.push('');

    for (const entry of entries) {
      lines.push(`### ${entry.name}`);
      lines.push('');
      lines.push(`- **葬身之处**: ${entry.file}:${entry.startLine}-${entry.endLine}`);
      lines.push(`- **类型**: ${getTypeDisplayName(entry.type)}`);
      lines.push(`- **行数**: ${entry.lineCount}`);
      lines.push(`- **置信度**: ${entry.confidence === 'high' ? '高' : '中'}`);
      if (entry.confidenceReason) {
        lines.push(`- **置信原因**: ${getConfidenceReasonDisplay(entry.confidenceReason)}`);
      }
      lines.push(`- **推断职责**: ${entry.purpose}`);
      lines.push(`- **死因类别**: ${entry.deathCause}`);

      if (entry.trace) {
        const trace = entry.trace;
        if (trace.author && trace.author !== '未知') {
          lines.push(`- **墓碑匠**: ${trace.author}`);
        }
        if (trace.createdAt && trace.createdAt !== '未知') {
          lines.push(`- **出生日期**: ${formatDate(trace.createdAt)}`);
        }
        if (trace.diedAt) {
          lines.push(`- **死亡日期**: ${formatDate(trace.diedAt)}`);
        }
        if (trace.lifespanDays > 0) {
          lines.push(`- **存活天数**: ${trace.lifespanDays} 天`);
        } else if (trace.diedAt) {
          lines.push(`- **存活天数**: 出生即死亡`);
        }
        if (trace.traceStatus !== 'ok') {
          lines.push(`- **追溯状态**: ${getTraceStatusDisplay(trace.traceStatus)}`);
        }
        if (trace.isRenamed && trace.renamedTo) {
          lines.push(`- **曾用名**: 已重命名为 ${trace.renamedTo}`);
        }
        if (trace.keyModifications.length > 0) {
          lines.push(`- **关键修改记录**:`);
          for (const mod of trace.keyModifications) {
            lines.push(`  - \`${mod.commit.slice(0, 8)}\` ${formatDate(mod.date)} by ${mod.author}: ${mod.message}`);
          }
        }
      }

      lines.push('');
      lines.push(`> 🪦 ${entry.epitaph}`);

      if (entry.isSuspicious && entry.suspiciousWarning) {
        lines.push('');
        lines.push(`> ⚠️ ${entry.suspiciousWarning}`);
      }

      if (entry.legacy.description) {
        lines.push('');
        lines.push(`- **遗产分析**: ${entry.legacy.description}`);
      }

      if (entry.codeSnippet) {
        lines.push('');
        lines.push('```');
        lines.push(entry.codeSnippet);
        lines.push('```');
      }

      lines.push('');
    }
  }

  // Cleanup recommendations
  lines.push('## 清理建议');
  lines.push('');

  if (cleanup.safe.length > 0) {
    lines.push('### 🟢 可安全删除');
    lines.push('');
    for (const item of cleanup.safe.slice(0, 10)) {
      const reason = item.confidenceReason ? ` [${getConfidenceReasonDisplay(item.confidenceReason)}]` : '';
      lines.push(`- **${item.name}** — ${item.file} (${item.lineCount} 行)${reason}`);
    }
    if (cleanup.safe.length > 10) {
      lines.push(`- ... 共 ${cleanup.safe.length} 项`);
    }
    lines.push('');
  }

  if (cleanup.review.length > 0) {
    lines.push('### 🟡 建议审查');
    lines.push('');
    for (const item of cleanup.review.slice(0, 10)) {
      const reason = item.confidenceReason ? ` [${getConfidenceReasonDisplay(item.confidenceReason)}]` : '';
      lines.push(`- **${item.name}** — ${item.file} (${item.lineCount} 行)${reason}`);
    }
    if (cleanup.review.length > 10) {
      lines.push(`- ... 共 ${cleanup.review.length} 项`);
    }
    lines.push('');
  }

  if (cleanup.cautious.length > 0) {
    lines.push('### 🔴 谨慎处理');
    lines.push('');
    for (const item of cleanup.cautious.slice(0, 10)) {
      lines.push(`- **${item.name}** — ${item.file} (${item.lineCount} 行)`);
    }
    if (cleanup.cautious.length > 10) {
      lines.push(`- ... 共 ${cleanup.cautious.length} 项`);
    }
    lines.push('');
  }

  // Priority cleanup
  if (stats.priorityCleanup.length > 0) {
    lines.push('### 优先清理列表（按行数排序）');
    lines.push('');
    for (const item of stats.priorityCleanup) {
      lines.push(`- ${item.name} — ${item.file} (${item.lineCount} 行)`);
    }
    lines.push('');
  }

  // Warnings
  const allWarnings = [...result.summary.errors, ...phase2.warnings, ...phase3.warnings];
  if (allWarnings.length > 0) {
    lines.push('## 警告');
    lines.push('');
    for (const warning of allWarnings) {
      lines.push(`- ${warning}`);
    }
    lines.push('');
  }

  if (result.skippedFiles && result.skippedFiles.length > 0) {
    lines.push('## 跳过的文件');
    lines.push('');
    for (const skipped of result.skippedFiles) {
      lines.push(`- ${skipped.file}: ${skipped.reason}`);
    }
    lines.push('');
  }

  if (isSimplified) {
    lines.push('> **注意**: 当前项目非 Git 仓库，报告为简化模式，部分信息不可用。');
    lines.push('');
  }

  return lines.join('\n');
}

// =============================================================================
// HTML Report with Phase 3 + SVG Charts (SubTask 5.2 + 5.3)
// =============================================================================

export function generateHtmlReport(
  result: ScanResult,
  phase2: Phase2Result,
  phase3: Phase3Result
): string {
  const { entries, cleanup, stats, isSimplified } = phase3;

  // Generate SVG charts
  const pieChart = generatePieChart(stats.typeDistribution);
  const barChart = !isSimplified ? generateBarChart(phase2.traces) : '';
  const heatmap = !isSimplified ? generateHeatmap(phase2.traces, entries) : '';

  // Tombstone cards
  const tombstoneCards = entries.map(entry => {
    const trace = entry.trace;
    return `
  <div class="tombstone">
    <div class="name">${escapeHtml(entry.name)}</div>
    <div class="meta">
      ${escapeHtml(entry.file)}:${entry.startLine}-${entry.endLine} | ${getTypeDisplayName(entry.type)} | ${entry.lineCount} 行 |
      <span class="confidence-${entry.confidence}">${entry.confidence === 'high' ? '高' : '中'}</span>
      ${entry.confidenceReason ? ` | ${getConfidenceReasonDisplay(entry.confidenceReason)}` : ''}
    </div>
    <div class="meta">职责: ${escapeHtml(entry.purpose)} | 死因: ${entry.deathCause}</div>
    ${trace ? `
    <div class="meta">
      ${trace.author !== '未知' ? `墓碑匠: ${escapeHtml(trace.author)}` : ''}
      ${trace.createdAt !== '未知' ? ` | 出生: ${formatDate(trace.createdAt)}` : ''}
      ${trace.diedAt ? ` | 死亡: ${formatDate(trace.diedAt)}` : ''}
      ${trace.lifespanDays > 0 ? ` | 存活: ${trace.lifespanDays} 天` : trace.diedAt ? ' | 出生即死亡' : ''}
    </div>` : ''}
    <div class="epitaph">🪦 ${escapeHtml(entry.epitaph)}</div>
    ${entry.isSuspicious ? `<div class="epitaph warning-text">⚠️ ${escapeHtml(entry.suspiciousWarning || '')}</div>` : ''}
    ${entry.legacy.description ? `<div class="meta">遗产: ${escapeHtml(entry.legacy.description)}</div>` : ''}
    ${entry.codeSnippet ? `<div class="code-snippet">${escapeHtml(entry.codeSnippet)}</div>` : ''}
  </div>`;
  }).join('');

  // Cleanup lists
  const safeItems = cleanup.safe.map(i => `<li><strong>${escapeHtml(i.name)}</strong> — ${escapeHtml(i.file)} (${i.lineCount} 行)${i.confidenceReason ? ` [${getConfidenceReasonDisplay(i.confidenceReason)}]` : ''}</li>`).join('');
  const reviewItems = cleanup.review.map(i => `<li><strong>${escapeHtml(i.name)}</strong> — ${escapeHtml(i.file)} (${i.lineCount} 行)${i.confidenceReason ? ` [${getConfidenceReasonDisplay(i.confidenceReason)}]` : ''}</li>`).join('');
  const cautiousItems = cleanup.cautious.map(i => `<li><strong>${escapeHtml(i.name)}</strong> — ${escapeHtml(i.file)} (${i.lineCount} 行)</li>`).join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>⚰️ 死代码墓地报告</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #1a1a2e; color: #e0e0e0; line-height: 1.6; padding: 40px;
      max-width: 1200px; margin: 0 auto;
    }
    h1 { color: #c0c0c0; border-bottom: 2px solid #333; padding-bottom: 10px; margin-bottom: 20px; }
    h2 { color: #a0a0a0; margin-top: 30px; margin-bottom: 15px; }
    h3 { color: #909090; margin-top: 20px; margin-bottom: 10px; }
    .summary {
      background: #16213e; padding: 20px; border-radius: 8px; margin: 20px 0;
      border-left: 4px solid #0f3460;
    }
    .summary ul { list-style: none; padding: 0; }
    .summary li { margin: 8px 0; padding-left: 20px; position: relative; }
    .summary li::before { content: '•'; color: #533483; position: absolute; left: 0; }
    .stats-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 15px; margin: 15px 0;
    }
    .stat-card {
      background: #16213e; padding: 15px; border-radius: 8px; text-align: center;
      border: 1px solid #333;
    }
    .stat-card .value { font-size: 2em; font-weight: bold; color: #e94560; }
    .stat-card .label { color: #888; font-size: 0.9em; }
    .charts {
      display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin: 20px 0;
    }
    .chart-card {
      background: #16213e; padding: 20px; border-radius: 8px; border: 1px solid #333;
      overflow-x: auto;
    }
    .chart-card.full-width { grid-column: 1 / -1; }
    .chart-placeholder {
      padding: 30px; text-align: center; color: #888; font-style: italic;
    }
    .tombstone {
      background: #0f3460; padding: 15px; border-radius: 8px; margin: 15px 0;
      border-left: 4px solid #533483; transition: transform 0.2s;
    }
    .tombstone:hover { transform: translateX(5px); }
    .tombstone .name { font-size: 1.1em; font-weight: bold; color: #e94560; }
    .tombstone .meta { color: #888; font-size: 0.9em; margin-top: 5px; }
    .tombstone .epitaph {
      font-style: italic; color: #c0c0c0; margin-top: 8px; padding: 10px;
      background: #1a1a2e; border-radius: 4px;
    }
    .tombstone .warning-text { color: #ff9800; }
    .code-snippet {
      background: #0d1117; padding: 12px; border-radius: 4px; font-family: 'Cascadia Code', 'Fira Code', monospace;
      white-space: pre-wrap; color: #8b949e; margin-top: 10px; overflow-x: auto; font-size: 0.9em;
    }
    .confidence-high { color: #e94560; font-weight: bold; }
    .confidence-medium { color: #f57c00; font-weight: bold; }
    .cleanup-section { margin-top: 20px; }
    .cleanup-section ul { list-style: none; padding: 0; }
    .cleanup-section li {
      margin: 6px 0; padding: 8px 12px; background: #16213e; border-radius: 4px;
      border-left: 3px solid #333;
    }
    .warnings { margin-top: 20px; }
    .warnings li { color: #ff9800; margin: 4px 0; }
    @media (max-width: 768px) {
      .charts { grid-template-columns: 1fr; }
      body { padding: 20px; }
    }
  </style>
</head>
<body>
  <h1>⚰️ 死代码墓地报告</h1>

  <h2>墓地统计摘要</h2>
  <div class="summary">
    <ul>
      <li><strong>死代码总数</strong>: ${stats.totalItems}</li>
      <li><strong>总行数</strong>: ${stats.totalLines}</li>
      <li><strong>高置信度</strong>: ${stats.byConfidence.high}</li>
      <li><strong>中置信度</strong>: ${stats.byConfidence.medium}</li>
      <li><strong>检测到的语言</strong>: ${result.summary.languagesDetected.join(', ') || '无'}</li>
      ${stats.longestLived ? `<li><strong>最长寿</strong>: ${escapeHtml(stats.longestLived.name)}（${stats.longestLived.days} 天）</li>` : ''}
      ${stats.shortestLived ? `<li><strong>最短命</strong>: ${escapeHtml(stats.shortestLived.name)}（${stats.shortestLived.days} 天）</li>` : ''}
      ${stats.topMasons.length > 0 ? `<li><strong>最高产墓碑匠</strong>: ${stats.topMasons.map(m => `${escapeHtml(m.name)} (${m.count} 项)`).join('、')}</li>` : ''}
      ${isSimplified ? '<li><strong>模式</strong>: 非 Git 仓库，简化模式</li>' : ''}
    </ul>
  </div>

  ${stats.totalItems > 0 ? `
  <div class="stats-grid">
    <div class="stat-card">
      <div class="value">${stats.totalItems}</div>
      <div class="label">死代码项</div>
    </div>
    <div class="stat-card">
      <div class="value">${stats.totalLines}</div>
      <div class="label">总行数</div>
    </div>
    ${stats.longestLived ? `
    <div class="stat-card">
      <div class="value">${stats.longestLived.days}</div>
      <div class="label">最长寿（天）</div>
    </div>` : ''}
    ${stats.shortestLived ? `
    <div class="stat-card">
      <div class="value">${stats.shortestLived.days}</div>
      <div class="label">最短命（天）</div>
    </div>` : ''}
  </div>` : ''}

  ${stats.totalItems > 0 ? `
  <h2>可视化分析</h2>
  <div class="charts">
    <div class="chart-card">
      <h3>死代码类型分布</h3>
      ${pieChart}
    </div>
    ${!isSimplified ? `
    <div class="chart-card">
      <h3>存活时间分布</h3>
      ${barChart}
    </div>
    <div class="chart-card full-width">
      <h3>作者贡献热力图</h3>
      ${heatmap}
    </div>
    ` : `
    <div class="chart-card full-width">
      <div class="chart-placeholder">非 Git 仓库，存活时间分布图和作者贡献热力图不可用</div>
    </div>
    `}
  </div>` : ''}

  ${entries.length > 0 ? `<h2>墓地清单</h2>${tombstoneCards}` : '<p>未发现死代码。</p>'}

  <h2>清理建议</h2>
  ${cleanup.safe.length > 0 ? `<h3 class="confidence-high">🟢 可安全删除</h3><ul>${safeItems}</ul>` : ''}
  ${cleanup.review.length > 0 ? `<h3 style="color:#f57c00">🟡 建议审查</h3><ul>${reviewItems}</ul>` : ''}
  ${cleanup.cautious.length > 0 ? `<h3 style="color:#e94560">🔴 谨慎处理</h3><ul>${cautiousItems}</ul>` : ''}

  ${[...result.summary.errors, ...phase2.warnings, ...phase3.warnings].length > 0 ? `
  <h2>警告</h2>
  <ul class="warnings">
    ${[...result.summary.errors, ...phase2.warnings, ...phase3.warnings].map(w => `<li>${escapeHtml(w)}</li>`).join('')}
  </ul>` : ''}
</body>
</html>`;
}

// =============================================================================
// Main Report Generator Entry
// =============================================================================

export function generateReport(
  result: ScanResult,
  phase2: Phase2Result,
  phase3: Phase3Result,
  format: OutputFormat
): string {
  if (format === 'html') {
    return generateHtmlReport(result, phase2, phase3);
  }
  return generateMarkdownReport(result, phase2, phase3);
}
