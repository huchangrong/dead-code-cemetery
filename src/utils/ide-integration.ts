import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DeadCodeItem } from '../scanners/js-ts-scanner.js';
import type { Phase3Result, CleanupRecommendations, CleanupItem } from '../reporters/epitaph-generator.js';

// =============================================================================
// 类型定义
// =============================================================================

interface DeleteSuggestion {
  id: string;
  name: string;
  file: string;
  startLine: number;
  endLine: number;
  type: 'file' | 'function' | 'variable' | 'batch';
  command: string;
}

interface IdeConfigItem {
  id: string;
  type: string;
  name: string;
  file: string;
  line: number;
  confidence: string;
  action: 'delete' | 'review' | 'keep';
}

interface IdeConfig {
  version: string;
  generatedAt: string;
  items: IdeConfigItem[];
}

// =============================================================================
// 删除建议生成 (15.1)
// =============================================================================

export function generateDeleteSuggestions(
  items: DeadCodeItem[],
  cleanup: CleanupRecommendations
): DeleteSuggestion[] {
  const suggestions: DeleteSuggestion[] = [];

  // 仅对可安全删除的项生成建议
  for (const item of items) {
    const isSafe = cleanup.safe.some((s) => s.id === item.id);
    if (!isSafe) continue;

    if (item.type === 'unused_file') {
      // 单文件删除
      suggestions.push({
        id: item.id,
        name: item.name,
        file: item.file,
        startLine: 1,
        endLine: item.endLine,
        type: 'file',
        command: `rm "${item.file}"`,
      });
    } else {
      // 函数/变量删除（精确行范围）
      suggestions.push({
        id: item.id,
        name: item.name,
        file: item.file,
        startLine: item.startLine,
        endLine: item.endLine,
        type: item.type === 'unused_function' ? 'function' : 'variable',
        command: `# 删除 ${item.name} (${item.file}:${item.startLine}-${item.endLine})`,
      });
    }
  }

  return suggestions;
}

// =============================================================================
// .deadcode-cleanup.sh 脚本生成 (15.2)
// =============================================================================

export function generateCleanupScript(
  suggestions: DeleteSuggestion[],
  projectPath: string
): string {
  const lines: string[] = [];

  lines.push('#!/bin/bash');
  lines.push('# ============================================================');
  lines.push('# 死代码清理脚本 — 由 dead-code-cemetery 生成');
  lines.push(`# 生成时间: ${new Date().toISOString()}`);
  lines.push('# ============================================================');
  lines.push('#');
  lines.push('# ⚠️  警告：请仔细审查以下命令，确认无误后再执行');
  lines.push('#       建议先在 Git 分支上执行，方便回滚');
  lines.push('#');
  lines.push('# 使用方法：');
  lines.push('#   1. 审查每条命令，确认要删除的代码确实不需要');
  lines.push('#   2. 取消注释要执行的命令（删除行首的 # ）');
  lines.push('#   3. 运行: bash .deadcode-cleanup.sh');
  lines.push('# ============================================================');
  lines.push('');
  lines.push('set -e');
  lines.push(`cd "${projectPath}"`);
  lines.push('');

  // 按文件分组
  const byFile = new Map<string, DeleteSuggestion[]>();
  for (const sug of suggestions) {
    if (!byFile.has(sug.file)) {
      byFile.set(sug.file, []);
    }
    byFile.get(sug.file)!.push(sug);
  }

  for (const [file, fileSuggestions] of byFile) {
    lines.push(`# --- ${file} ---`);

    for (const sug of fileSuggestions) {
      if (sug.type === 'file') {
        lines.push(`# [${sug.id}] 删除文件: ${sug.name}`);
        lines.push(`# rm "${sug.file}"`);
      } else {
        lines.push(`# [${sug.id}] 删除 ${sug.name} (行 ${sug.startLine}-${sug.endLine})`);
        lines.push(`# sed -i '${sug.startLine},${sug.endLine}d' "${sug.file}"`);
      }
    }

    lines.push('');
  }

  lines.push('# ============================================================');
  lines.push('# 清理完成');
  lines.push('# ============================================================');

  return lines.join('\n');
}

// =============================================================================
// .deadcode.json IDE 配置文件生成 (15.3)
// =============================================================================

export function generateIdeConfig(
  items: DeadCodeItem[],
  phase3: Phase3Result
): IdeConfig {
  const ideItems: IdeConfigItem[] = items.map((item) => {
    // 判断 action
    let action: 'delete' | 'review' | 'keep' = 'review';
    const isSafe = phase3.cleanup.safe.some((s) => s.id === item.id);
    const isCautious = phase3.cleanup.cautious.some((s) => s.id === item.id);

    if (isSafe) {
      action = 'delete';
    } else if (isCautious) {
      action = 'keep';
    }

    return {
      id: item.id,
      type: item.type,
      name: item.name,
      file: item.file,
      line: item.startLine,
      confidence: item.confidence,
      action,
    };
  });

  return {
    version: '1.0',
    generatedAt: new Date().toISOString(),
    items: ideItems,
  };
}

export function writeIdeConfig(projectPath: string, config: IdeConfig): void {
  const configPath = join(projectPath, '.deadcode.json');
  const content = JSON.stringify(config, null, 2);
  writeFileSync(configPath, content, 'utf-8');
}

// =============================================================================
// 完整的 IDE 集成输出
// =============================================================================

export function generateIdeIntegration(
  items: DeadCodeItem[],
  phase3: Phase3Result,
  projectPath: string
): {
  suggestions: DeleteSuggestion[];
  script: string;
  ideConfig: IdeConfig;
} {
  const suggestions = generateDeleteSuggestions(items, phase3.cleanup);
  const script = generateCleanupScript(suggestions, projectPath);
  const ideConfig = generateIdeConfig(items, phase3);

  return { suggestions, script, ideConfig };
}
