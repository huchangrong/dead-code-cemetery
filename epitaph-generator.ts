import { DeadCodeItem } from './js-ts-scanner.js';
import { Phase2Result, GitTraceItem } from './git-archaeology.js';

// =============================================================================
// 类型定义
// =============================================================================

/** 死因类别 */
export type DeathCauseCategory =
  | '技术迁移'
  | '被替代'
  | '主动移除'
  | '标记废弃'
  | '重构清理'
  | 'Bug修复后遗留'
  | '出生即死亡'
  | '原因不明';

/** 遗产分析结果 */
export interface LegacyAnalysis {
  /** 删除需联动的符号（被此死代码引用的活代码） */
  requires联动: string[];
  /** 可随主代码一并删除的符号（引用了此死代码的其他死代码） */
  canDeleteTogether: string[];
  /** 无引用关系，可安全删除 */
  safeToDelete: boolean;
  /** 遗产描述文字 */
  description: string;
}

/** 单条墓志铭 */
export interface EpitaphEntry {
  id: string;
  /** 死代码名称 */
  name: string;
  /** 死代码类型 */
  type: DeadCodeItem['type'];
  /** 文件路径 */
  file: string;
  /** 起始行 */
  startLine: number;
  /** 结束行 */
  endLine: number;
  /** 行数 */
  lineCount: number;
  /** 置信度 */
  confidence: 'high' | 'medium';
  /** 置信原因 */
  confidenceReason?: string;
  /** 代码摘要 */
  codeSnippet: string;
  /** 推断的职责 */
  purpose: string;
  /** 死因类别 */
  deathCause: DeathCauseCategory;
  /** 墓志铭文字 */
  epitaph: string;
  /** 遗产分析 */
  legacy: LegacyAnalysis;
  /** 疑似空棺警告（仅 confidence=medium 且有 confidenceReason 时为 true） */
  isSuspicious: boolean;
  /** 疑似空棺警告文字 */
  suspiciousWarning?: string;
  /** Git 考古数据（可能为 null） */
  trace: GitTraceItem | null;
}

/** 清理建议条目 */
export interface CleanupItem {
  id: string;
  name: string;
  file: string;
  lineCount: number;
  confidenceReason?: string;
}

/** 清理建议分类 */
export interface CleanupRecommendations {
  /** 可安全删除 */
  safe: CleanupItem[];
  /** 建议审查 */
  review: CleanupItem[];
  /** 谨慎处理 */
  cautious: CleanupItem[];
}

/** 墓地统计摘要 */
export interface CemeteryStats {
  /** 总数 */
  totalItems: number;
  /** 按 confidence 分类 */
  byConfidence: {
    high: number;
    medium: number;
    /** medium 项再按 confidenceReason 子类分 */
    mediumReasons: Record<string, number>;
  };
  /** 总行数 */
  totalLines: number;
  /** 最长寿（排除 0 天） */
  longestLived: { name: string; days: number; file: string } | null;
  /** 最短命（排除 0 天） */
  shortestLived: { name: string; days: number; file: string } | null;
  /** 最高产墓碑匠取前 3 名 */
  topMasons: { name: string; count: number }[];
  /** 死代码类型分布 */
  typeDistribution: Record<string, number>;
  /** 优先清理列表按行数排序最多 10 条 */
  priorityCleanup: { id: string; name: string; file: string; lineCount: number }[];
}

/** Phase 3 完整输出 */
export interface Phase3Result {
  /** 所有墓志铭条目 */
  entries: EpitaphEntry[];
  /** 清理建议 */
  cleanup: CleanupRecommendations;
  /** 墓地统计 */
  stats: CemeteryStats;
  /** 是否为非 Git 仓库的简化模式 */
  isSimplified: boolean;
  /** 警告 */
  warnings: string[];
}

// =============================================================================
// 墓志铭模板系统
// =============================================================================

/** 8 个死因类别，每组 3-5 个模板 */
const EPITAPH_TEMPLATES: Record<DeathCauseCategory, string[]> = {
  '技术迁移': [
    '此处长眠着{purpose}，因技术迁移而被遗忘。',
    '{purpose}已随旧技术栈一同沉睡。',
    '安息吧，{purpose}——新技术的浪潮已将你淹没。',
    '{purpose}在技术迁移的洪流中失去了立足之地。',
    '旧时代的遗物{purpose}，已被新时代的光芒照不见。',
  ],
  '被替代': [
    '{purpose}已被更好的实现替代，含笑九泉。',
    '此处安葬{purpose}，后来者已接过它的使命。',
    '{purpose}光荣退役，替代者已青出于蓝。',
    '安息吧{purpose}，你的使命由更优秀的继承者延续。',
  ],
  '主动移除': [
    '{purpose}被开发者亲手送入墓地。',
    '安息吧{purpose}，你的使命已被判定终结。',
    '{purpose}在一次果决的清理中被移除。',
    '开发者亲手为{purpose}写下了终章。',
  ],
  '标记废弃': [
    '{purpose}已被标记废弃，等待最终清理。',
    '此处长眠着{purpose}——已被宣判死刑，缓期执行。',
    '{purpose}在 deprecated 的阴影下苟延残喘，终归尘土。',
    '废弃标记下的{purpose}，终于等来了安息之日。',
  ],
  '重构清理': [
    '{purpose}在重构中被清理，代码因此更整洁。',
    '安息吧{purpose}，重构的铁帚已将你扫除。',
    '{purpose}在代码重构的手术台上被移除。',
    '重构之风吹过，{purpose}随风而逝。',
  ],
  'Bug修复后遗留': [
    '{purpose}是Bug修复后的遗留物，已完成使命。',
    '此处安葬{purpose}——Bug已修复，你已无用武之地。',
    '{purpose}因Bug而生，随Bug修复而去。',
    'Bug的幽灵散去后，{purpose}再无存在的理由。',
  ],
  '出生即死亡': [
    '{purpose}出生即死亡，从未被世人引用。',
    '此处长眠着{purpose}——生不逢时，从未被需要。',
    '{purpose}从诞生之日起便是孤儿，无人问津。',
    '可怜的{purpose}，来到世上便已被遗忘。',
    '{purpose}的一生：出生、被写下、从未被调用。完。',
  ],
  '原因不明': [
    '{purpose}不知为何被遗忘，死因成谜。',
    '安息吧{purpose}，你的离去无人知晓原因。',
    '{purpose}在历史的迷雾中悄然消逝。',
    '无人记得{purpose}为何被抛弃，只有代码记得它来过。',
  ],
};

// =============================================================================
// 哈希函数（用于模板轮询选择）
// =============================================================================

function hashId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

// =============================================================================
// 职责推断逻辑
// =============================================================================

/** 类型中文显示名 */
const TYPE_DISPLAY_NAMES: Record<string, string> = {
  unused_function: '未使用函数',
  unused_variable: '未使用变量',
  unused_file: '未使用文件',
  dead_branch: '死分支',
  deprecated_config: '废弃配置',
};

function getTypeDisplayName(type: string): string {
  return TYPE_DISPLAY_NAMES[type] || type;
}

/**
 * 推断死代码的职责
 * 优先级：代码名语义 > codeSnippet 注释 > 文件路径语义 > 默认值"某段逻辑"
 */
export function inferPurpose(item: DeadCodeItem): string {
  // 1. 代码名语义
  if (item.name && item.name !== 'unknown') {
    const name = item.name.replace(/[_-]/g, ' ').trim();
    if (name.length > 0 && name.length < 50) {
      return `${getTypeDisplayName(item.type)}「${name}」`;
    }
  }

  // 2. codeSnippet 注释
  if (item.codeSnippet) {
    const commentMatch = item.codeSnippet.match(/(?:\/\/|#|\/\*)\s*(.+?)(?:\*\/)?$/m);
    if (commentMatch) {
      return `某段逻辑（${commentMatch[1].slice(0, 30)}）`;
    }
  }

  // 3. 文件路径语义
  if (item.file) {
    const pathParts = item.file.split(/[\/\\]/);
    const meaningful = pathParts.filter(
      (p) => !['src', 'lib', 'dist', 'build', 'index', 'node_modules'].includes(p)
    );
    if (meaningful.length > 0) {
      return `${getTypeDisplayName(item.type)}（${meaningful.slice(-2).join('/')}）`;
    }
  }

  // 4. 默认值
  return '某段逻辑';
}

// =============================================================================
// 死因推断逻辑
// =============================================================================

/** 关键词→死因类别映射 */
const DEATH_CAUSE_KEYWORDS: Record<DeathCauseCategory, string[]> = {
  '技术迁移': ['migrate', 'migration', '迁移', 'upgrade', '升级', 'v2', 'v3', 'rewrite', '重写'],
  '被替代': ['replace', '替代', 'substitute', 'instead', 'switch to', '切换'],
  '主动移除': ['remove', 'delete', '删除', '移除', 'clean up', 'cleanup', '清理', 'clear'],
  '标记废弃': ['deprecated', '废弃', 'obsolete', 'legacy', '过时'],
  '重构清理': ['refactor', '重构', 'restructure', 'reorganize', '重组'],
  'Bug修复后遗留': ['fix', 'bug', '修复', 'hotfix', 'patch', '补丁'],
  '出生即死亡': ['born dead', '出生即死亡', 'never used', '从未被引用'],
  '原因不明': [],
};

/**
 * 推断死因类别
 * 基于 Phase 2 的 deathMessage 字段关键词匹配
 * 存活天数为 0 优先判定"出生即死亡"
 * 7 个关键词类别 + 无匹配→原因不明
 */
export function inferDeathCause(trace: GitTraceItem | null): DeathCauseCategory {
  if (!trace) return '原因不明';

  // 存活天数为 0 优先判定"出生即死亡"
  if (trace.lifespanDays === 0 && trace.diedAt) {
    return '出生即死亡';
  }

  if (!trace.deathMessage) return '原因不明';

  const msg = trace.deathMessage.toLowerCase();

  // 关键词匹配
  for (const [category, keywords] of Object.entries(DEATH_CAUSE_KEYWORDS)) {
    for (const keyword of keywords) {
      if (msg.includes(keyword)) {
        return category as DeathCauseCategory;
      }
    }
  }

  return '原因不明';
}

// =============================================================================
// 遗产分析
// =============================================================================

/**
 * 分析死代码的遗产（引用关系）
 * - 被死代码引用→删除需联动
 * - 引用了死代码→可随主代码一并删除
 * - 无引用→可安全删除
 */
export function analyzeLegacy(
  item: DeadCodeItem,
  allItems: DeadCodeItem[]
): LegacyAnalysis {
  const requires联动: string[] = [];
  const canDeleteTogether: string[] = [];

  // referencedBy: 引用了此死代码的其他符号
  // references: 此死代码引用的其他符号
  if (item.references && item.references.length > 0) {
    for (const ref of item.references) {
      // 检查引用的目标是否也是死代码
      const refTarget = allItems.find(
        (other) => other.id !== item.id && (other.name === ref || other.file === ref)
      );
      if (refTarget) {
        // 引用的目标也是死代码 → 可一并删除
        canDeleteTogether.push(ref);
      } else {
        // 引用的目标是活代码 → 删除时需联动
        requires联动.push(ref);
      }
    }
  }

  // referencedBy 中的死代码也可以一并删除
  if (item.referencedBy && item.referencedBy.length > 0) {
    for (const refBy of item.referencedBy) {
      const refSource = allItems.find(
        (other) => other.id !== item.id && (other.name === refBy || other.file === refBy)
      );
      if (refSource && !canDeleteTogether.includes(refBy)) {
        canDeleteTogether.push(refBy);
      }
    }
  }

  const safeToDelete = requires联动.length === 0;

  // 生成描述文字
  let description: string;
  if (safeToDelete && canDeleteTogether.length === 0) {
    description = '无引用关系，可安全删除';
  } else if (safeToDelete && canDeleteTogether.length > 0) {
    description = `可安全删除，建议与 ${canDeleteTogether.join('、')} 一并清理`;
  } else {
    description = `删除需联动：引用了 ${requires联动.join('、')}，请确认是否影响其他功能`;
  }

  return { requires联动, canDeleteTogether, safeToDelete, description };
}

// =============================================================================
// 墓志铭文字生成
// =============================================================================

/**
 * 生成墓志铭文字
 * 模板 + 上下文填充机制，不依赖 LLM，确保离线可用和输出确定性
 */
export function generateEpitaphText(
  item: DeadCodeItem,
  purpose: string,
  deathCause: DeathCauseCategory
): string {
  const templates = EPITAPH_TEMPLATES[deathCause] || EPITAPH_TEMPLATES['原因不明'];

  // 轮询溢出机制：当死代码数量超过模板数量时循环使用第 (N mod 模板数) 个模板
  const templateIndex = hashId(item.id) % templates.length;
  const template = templates[templateIndex];

  // 上下文填充
  return template.replace(/\{purpose\}/g, purpose);
}

// =============================================================================
// 疑似死代码特殊标注
// =============================================================================

/** 置信原因中文显示名 */
const CONFIDENCE_REASON_DISPLAY: Record<string, string> = {
  exported_unused: '导出但未使用',
  decorator_registration: '装饰器注册',
  deprecated_config_file: '废弃的配置文件',
  has_attributes: '有属性标记',
  dynamic_call: '动态调用',
  dynamic_import: '动态导入',
  global_registration: '全局注册',
};

export function getConfidenceReasonDisplay(reason: string): string {
  return CONFIDENCE_REASON_DISPLAY[reason] || reason;
}

/**
 * 判断是否为疑似死代码并生成警告
 * ⚠️ 此墓可能为空棺——疑似仍被暗中召唤
 */
function buildSuspiciousAnnotation(item: DeadCodeItem): {
  isSuspicious: boolean;
  warning?: string;
} {
  if (item.confidence === 'medium' && item.confidenceReason) {
    return {
      isSuspicious: true,
      warning: `⚠️ 此墓可能为空棺——疑似仍被暗中召唤（${getConfidenceReasonDisplay(item.confidenceReason)}）`,
    };
  }
  return { isSuspicious: false };
}

// =============================================================================
// 简化报告生成（非 Git 仓库场景）
// =============================================================================

/**
 * 非 Git 仓库场景：保留葬身之处/类型/行数/代码摘要
 * 其他字段标注"未知"，不生成墓志铭文字，仅输出结构化表格
 */
export function buildSimplifiedEntry(item: DeadCodeItem): EpitaphEntry {
  const { isSuspicious, warning } = buildSuspiciousAnnotation(item);
  const legacy = analyzeLegacy(item, []);

  return {
    id: item.id,
    name: item.name,
    type: item.type,
    file: item.file,
    startLine: item.startLine,
    endLine: item.endLine,
    lineCount: item.lineCount,
    confidence: item.confidence,
    confidenceReason: item.confidenceReason,
    codeSnippet: item.codeSnippet,
    purpose: inferPurpose(item),
    deathCause: '原因不明',
    epitaph: '', // 非 Git 仓库不生成墓志铭
    legacy,
    isSuspicious,
    suspiciousWarning: warning,
    trace: null,
  };
}

// =============================================================================
// 墓地统计摘要生成
// =============================================================================

/**
 * 生成墓地统计摘要
 * - 总数分 confidence 统计，medium 项再分 confidenceReason 子类
 * - 行数统计
 * - 最长寿/最短命（排除 0 天）
 * - 最高产墓碑匠取前 3 名
 * - 死代码类型分布
 * - 优先清理列表按行数排序最多 10 条
 */
export function generateCemeteryStats(
  items: DeadCodeItem[],
  traces: Map<string, GitTraceItem>
): CemeteryStats {
  const stats: CemeteryStats = {
    totalItems: items.length,
    byConfidence: {
      high: 0,
      medium: 0,
      mediumReasons: {},
    },
    totalLines: 0,
    longestLived: null,
    shortestLived: null,
    topMasons: [],
    typeDistribution: {},
    priorityCleanup: [],
  };

  if (items.length === 0) return stats;

  // Confidence 统计
  const masonCounts = new Map<string, number>();

  for (const item of items) {
    // 行数
    stats.totalLines += item.lineCount;

    // Confidence
    if (item.confidence === 'high') {
      stats.byConfidence.high++;
    } else {
      stats.byConfidence.medium++;
      if (item.confidenceReason) {
        stats.byConfidence.mediumReasons[item.confidenceReason] =
          (stats.byConfidence.mediumReasons[item.confidenceReason] || 0) + 1;
      }
    }

    // 类型分布
    stats.typeDistribution[item.type] =
      (stats.typeDistribution[item.type] || 0) + 1;

    // Git 考古数据
    const trace = traces.get(item.id);
    if (trace && trace.traceStatus === 'ok') {
      // 最长寿/最短命（排除 0 天）
      if (trace.lifespanDays > 0) {
        if (
          !stats.longestLived ||
          trace.lifespanDays > stats.longestLived.days
        ) {
          stats.longestLived = {
            name: item.name,
            days: trace.lifespanDays,
            file: item.file,
          };
        }
        if (
          !stats.shortestLived ||
          trace.lifespanDays < stats.shortestLived.days
        ) {
          stats.shortestLived = {
            name: item.name,
            days: trace.lifespanDays,
            file: item.file,
          };
        }
      }

      // 墓碑匠统计
      if (trace.author && trace.author !== '未知') {
        masonCounts.set(
          trace.author,
          (masonCounts.get(trace.author) || 0) + 1
        );
      }
    }
  }

  // 最高产墓碑匠取前 3 名
  stats.topMasons = [...masonCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, count]) => ({ name, count }));

  // 优先清理列表按行数排序最多 10 条
  stats.priorityCleanup = [...items]
    .sort((a, b) => b.lineCount - a.lineCount)
    .slice(0, 10)
    .map((item) => ({
      id: item.id,
      name: item.name,
      file: item.file,
      lineCount: item.lineCount,
    }));

  return stats;
}

// =============================================================================
// 清理建议分类
// =============================================================================

/**
 * 清理建议分类
 * 🟢 可安全删除: confidence=high 且无 confidenceReason
 * 🟡 建议审查: confidence=medium 或有 confidenceReason
 * 🔴 谨慎处理: 其余
 * 每类按行数从大到小排序，每条含 ID/名称/文件路径/行数/confidenceReason
 */
export function generateCleanupRecommendations(
  items: DeadCodeItem[],
  traces: Map<string, GitTraceItem>
): CleanupRecommendations {
  const safe: CleanupItem[] = [];
  const review: CleanupItem[] = [];
  const cautious: CleanupItem[] = [];

  for (const item of items) {
    const cleanupItem: CleanupItem = {
      id: item.id,
      name: item.name,
      file: item.file,
      lineCount: item.lineCount,
      confidenceReason: item.confidenceReason,
    };

    if (item.confidence === 'high' && !item.confidenceReason) {
      safe.push(cleanupItem);
    } else if (item.confidence === 'medium' || item.confidenceReason) {
      review.push(cleanupItem);
    } else {
      cautious.push(cleanupItem);
    }
  }

  // 每类按行数从大到小排序
  const sortByLines = (a: CleanupItem, b: CleanupItem) => b.lineCount - a.lineCount;
  safe.sort(sortByLines);
  review.sort(sortByLines);
  cautious.sort(sortByLines);

  return { safe, review, cautious };
}

// =============================================================================
// Phase 3 主入口
// =============================================================================

/**
 * Phase 3 — 墓志铭生成器
 * 输入：Phase 1 的扫描结果 + Phase 2 的 Git 考古数据
 * 输出：完整的墓志铭报告数据
 */
export function runPhase3(
  items: DeadCodeItem[],
  phase2: Phase2Result
): Phase3Result {
  const warnings: string[] = [];
  const isSimplified = !phase2.isGitRepo;

  // 生成每条死代码的墓志铭
  const entries: EpitaphEntry[] = items.map((item) => {
    const trace = phase2.traces.get(item.id) ?? null;

    if (isSimplified) {
      // 非 Git 仓库：简化模式
      return buildSimplifiedEntry(item);
    }

    // Git 仓库：完整模式
    const purpose = inferPurpose(item);
    const deathCause = inferDeathCause(trace);
    const epitaph = generateEpitaphText(item, purpose, deathCause);
    const legacy = analyzeLegacy(item, items);
    const { isSuspicious, warning } = buildSuspiciousAnnotation(item);

    return {
      id: item.id,
      name: item.name,
      type: item.type,
      file: item.file,
      startLine: item.startLine,
      endLine: item.endLine,
      lineCount: item.lineCount,
      confidence: item.confidence,
      confidenceReason: item.confidenceReason,
      codeSnippet: item.codeSnippet,
      purpose,
      deathCause,
      epitaph,
      legacy,
      isSuspicious,
      suspiciousWarning: warning,
      trace,
    };
  });

  // 统计摘要
  const stats = generateCemeteryStats(items, phase2.traces);

  // 清理建议
  const cleanup = generateCleanupRecommendations(items, phase2.traces);

  // 非 Git 仓库时添加警告
  if (isSimplified) {
    warnings.push('非 Git 仓库，Git 历史不可用，墓志铭和统计信息已简化');
  }

  // 追溯失败的条目警告
  for (const trace of phase2.traces.values()) {
    if (trace.traceStatus === 'trace_failed') {
      warnings.push(`条目 ${trace.id} 的 Git 追溯失败`);
    }
  }

  return {
    entries,
    cleanup,
    stats,
    isSimplified,
    warnings,
  };
}
