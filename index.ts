import { existsSync, statSync, accessSync, constants } from 'node:fs';
import { resolve, isAbsolute } from 'node:path';
import { execSync } from 'node:child_process';
import { scanProject } from './main-scanner.js';
import { SupportedLanguage } from './language-detector.js';
import { runPhase2, Phase2Result } from './git-archaeology.js';
import { runPhase3 } from './epitaph-generator.js';
import {
  generateReport,
  outputReport as writeReportToFile,
  reportProgress,
  reportPhaseStart,
  type OutputFormat,
} from './report-generator.js';
import { annotateCrossPackageReferences } from './cross-package-tracker.js';
import type { DeadCodeItem } from './js-ts-scanner.js';
import {
  readCache,
  writeCache,
  validateCache,
  buildCacheConfig,
  createCache,
  mergeCacheResults,
  detectChangedFiles,
  computeFilesHash,
  clearCache,
  tracesToRecord,
  recordToTraces,
} from './cache-manager.js';
import { StreamOutput, resolveOutputMode } from './stream-output.js';
import { generateInteractiveHtmlReport } from './interactive-report.js';
import {
  generateDeleteSuggestions,
  generateCleanupScript,
  generateIdeConfig,
  writeIdeConfig,
} from './ide-integration.js';
import { detectRevivals, parseRevivalPeriod } from './revival-warning.js';
import { loadMergedRules, VALID_PRESETS, type ResolvedFrameworkRules } from './framework-rules.js';
import { createIgnoreManager, filterIgnoredItems } from './ignore-manager.js';
import { initDebugMode, parseDebugArgs, debugPhase1, debugPhase2, debugPerformance, startTimer, endTimer, type DebugConfig } from './debug-mode.js';
import { generateVersionHeader, selectVersion, generateSchemaDoc, parseVersionArgs, formatVersion, CURRENT_VERSION, type SchemaVersion } from './schema-version.js';

// =============================================================================
// 类型定义
// =============================================================================

interface SkillParams {
  projectPath: string;
  language?: SupportedLanguage;
  excludePaths?: string[];
  outputFormat?: OutputFormat;
  outputPath?: string;
  since?: string;
  excludeExports?: boolean;
  excludeTypes?: boolean;
  perPackage?: boolean;
  includeTests?: boolean;
  crossPackage?: boolean;
  crossPackagePackages?: string[];
  // Task 11: Cache management
  noCache?: boolean;
  clearCache?: boolean;
  // Task 13: Stream output
  stream?: boolean;
  // Task 14: Interactive HTML
  interactive?: boolean;
  // Task 15: IDE integration
  ideConfig?: boolean;
  // Task 16: Revival warning
  revivalPeriod?: string;
  // Task 18: Framework rules
  preset?: string;
  // Task 20: Debug mode
  verbose?: boolean;
  debugLog?: string;
  verboseTimestamps?: boolean;
  // Task 21: Versioned output
  outputVersion?: string;
  schemaDoc?: boolean;
}

type SinceType = 'commit_hash' | 'date' | 'invalid';

interface ToolchainStatus {
  name: string;
  available: boolean;
  version?: string;
  degraded: boolean;
}

interface ScanResult {
  phase: number;
  status: 'success' | 'skipped' | 'failed';
  message: string;
  data?: unknown;
}

interface IncrementalConfig {
  since: string;
  sinceType: SinceType;
  isGitRepo: boolean;
  changedFiles: string[];
}

// =============================================================================
// 常量定义
// =============================================================================

const DEFAULT_EXCLUDE_PATHS: readonly string[] = [
  'node_modules',
  'vendor',
  'dist',
  'build',
  '.git',
  '__pycache__',
  '.venv',
  'target',
  'bin',
];

const VALID_LANGUAGES: readonly SupportedLanguage[] = [
  'javascript',
  'typescript',
  'python',
  'go',
  'rust',
  'java',
  'csharp',
  'kotlin',
  'swift',
];

const VALID_OUTPUT_FORMATS: readonly OutputFormat[] = ['markdown', 'html'];

const COMMIT_HASH_PATTERN = /^[0-9a-f]{7,40}$/;

// =============================================================================
// 参数校验与默认值填充
// =============================================================================

function validateProjectPath(projectPath: string): string {
  if (!projectPath || typeof projectPath !== 'string') {
    console.error('错误：projectPath 参数是必填项');
    process.exit(1);
  }

  const resolvedPath = isAbsolute(projectPath)
    ? resolve(projectPath)
    : resolve(process.cwd(), projectPath);

  if (!existsSync(resolvedPath)) {
    console.error(`错误：项目路径不存在：${resolvedPath}`);
    process.exit(1);
  }

  if (!statSync(resolvedPath).isDirectory()) {
    console.error(`错误：项目路径不是目录：${resolvedPath}`);
    process.exit(1);
  }

  try {
    accessSync(resolvedPath, constants.R_OK);
  } catch {
    console.error(`错误：无权限访问项目路径：${resolvedPath}`);
    process.exit(1);
  }

  return resolvedPath;
}

function validateLanguage(language?: string): SupportedLanguage | undefined {
  if (!language) return undefined;

  const normalized = language.toLowerCase() as SupportedLanguage;
  if (!VALID_LANGUAGES.includes(normalized)) {
    console.error(
      `错误：不支持的语言 "${language}"，支持的语言：${VALID_LANGUAGES.join(', ')}`
    );
    process.exit(1);
  }

  return normalized;
}

function validateOutputFormat(format?: string): OutputFormat {
  if (!format) return 'markdown';

  const normalized = format.toLowerCase() as OutputFormat;
  if (!VALID_OUTPUT_FORMATS.includes(normalized)) {
    console.error(
      `错误：不支持的输出格式 "${format}"，支持的格式：${VALID_OUTPUT_FORMATS.join(', ')}`
    );
    process.exit(1);
  }

  return normalized;
}

function validateSince(since?: string): { value: string; type: SinceType } | undefined {
  if (!since) return undefined;

  if (COMMIT_HASH_PATTERN.test(since)) {
    return { value: since, type: 'commit_hash' };
  }

  const parsed = new Date(since);
  if (!isNaN(parsed.getTime())) {
    return { value: since, type: 'date' };
  }

  console.error(
    `错误：无效的 --since 参数 "${since}"：既不是有效的 commit hash，也不是有效的日期字符串`
  );
  process.exit(1);
}

function fillDefaults(params: SkillParams): Required<
  Omit<SkillParams, 'language' | 'since' | 'outputPath' | 'crossPackagePackages' | 'preset' | 'debugLog' | 'outputVersion' | 'revivalPeriod'>
> & {
  language?: SupportedLanguage;
  since?: string;
  outputPath?: string;
  crossPackagePackages?: string[];
  preset?: string;
  debugLog?: string;
  outputVersion?: string;
  revivalPeriod?: string;
} {
  return {
    projectPath: params.projectPath,
    language: params.language,
    excludePaths: [...DEFAULT_EXCLUDE_PATHS, ...(params.excludePaths ?? [])],
    outputFormat: params.outputFormat ?? 'markdown',
    outputPath: params.outputPath,
    since: params.since,
    excludeExports: params.excludeExports ?? false,
    excludeTypes: params.excludeTypes ?? false,
    perPackage: params.perPackage ?? false,
    includeTests: params.includeTests ?? false,
    crossPackage: params.crossPackage ?? false,
    crossPackagePackages: params.crossPackagePackages,
    noCache: params.noCache ?? false,
    clearCache: params.clearCache ?? false,
    stream: params.stream ?? false,
    interactive: params.interactive ?? false,
    ideConfig: params.ideConfig ?? false,
    revivalPeriod: params.revivalPeriod,
    preset: params.preset,
    verbose: params.verbose ?? false,
    debugLog: params.debugLog,
    verboseTimestamps: params.verboseTimestamps ?? false,
    outputVersion: params.outputVersion,
    schemaDoc: params.schemaDoc ?? false,
  };
}

// =============================================================================
// 跨语言工具链检测
// =============================================================================

function checkToolchain(name: string, command: string): ToolchainStatus {
  try {
    const version = execSync(command, {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();

    return { name, available: true, version, degraded: false };
  } catch {
    return { name, available: false, degraded: true };
  }
}

function detectToolchains(): ToolchainStatus[] {
  const toolchains: ToolchainStatus[] = [
    checkToolchain('Python 3', 'python3 --version'),
    checkToolchain('Python (fallback)', 'python --version'),
    checkToolchain('Go', 'go version'),
    checkToolchain('Rust (cargo)', 'cargo --version'),
  ];

  const pythonAvailable =
    toolchains[0].available || toolchains[1].available;

  if (!pythonAvailable) {
    toolchains[0] = { name: 'Python', available: false, degraded: true };
  } else {
    toolchains[0] = {
      name: 'Python',
      available: true,
      version: toolchains[0].available
        ? toolchains[0].version
        : toolchains[1].version,
      degraded: false,
    };
  }

  return [toolchains[0], toolchains[2], toolchains[3]];
}

function logToolchainStatus(statuses: ToolchainStatus[]): void {
  for (const status of statuses) {
    if (status.degraded) {
      console.warn(`[警告] ${status.name} 工具链不可用，将降级为通用正则扫描器`);
    } else {
      console.error(`[信息] ${status.name} 可用: ${status.version}`);
    }
  }
}

// =============================================================================
// 增量扫描模式
// =============================================================================

function isGitRepo(projectPath: string): boolean {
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

function getChangedFiles(
  projectPath: string,
  since: string,
  sinceType: SinceType
): string[] {
  try {
    let command: string;

    if (sinceType === 'commit_hash') {
      command = `git diff --name-only ${since}..HEAD`;
    } else {
      command = `git diff --name-only --since="${since}"`;
    }

    const output = execSync(command, {
      cwd: projectPath,
      encoding: 'utf-8',
      timeout: 30000,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();

    if (!output) return [];

    return output
      .split('\n')
      .filter((file) => file.length > 0);
  } catch (error) {
    console.error(`[警告] 获取变更文件列表失败: ${error}`);
    return [];
  }
}

function buildIncrementalConfig(
  projectPath: string,
  since?: string,
  sinceType?: SinceType
): IncrementalConfig | null {
  if (!since || !sinceType) return null;

  const gitRepo = isGitRepo(projectPath);

  if (!gitRepo) {
    console.error('错误：增量扫描模式需要 Git 仓库，当前项目不是 Git 仓库');
    console.error('将以全量模式执行 Phase 1');
    return null;
  }

  const changedFiles = getChangedFiles(projectPath, since, sinceType);

  return {
    since,
    sinceType,
    isGitRepo: true,
    changedFiles,
  };
}

// =============================================================================
// AI Agent 集成接口
// =============================================================================

interface AgentReport {
  skill: string;
  version: string;
  status: 'success' | 'partial' | 'failed';
  params: Record<string, unknown>;
  phases: ScanResult[];
  output: string;
  warnings: string[];
  errors: string[];
}

function createEmptyReport(params: Record<string, unknown>): AgentReport {
  return {
    skill: 'dead-code-cemetery',
    version: '1.0.0',
    status: 'success',
    params,
    phases: [],
    output: '',
    warnings: [],
    errors: [],
  };
}

function finalizeReport(report: AgentReport): AgentReport {
  const hasErrors = report.errors.length > 0;
  const hasWarnings = report.warnings.length > 0;

  if (hasErrors) {
    report.status = 'failed';
  } else if (hasWarnings) {
    report.status = 'partial';
  }

  return report;
}

function outputReport(report: AgentReport, outputPath?: string): void {
  if (report.output) {
    writeReportToFile(report.output, outputPath);
  }

  for (const warning of report.warnings) {
    console.warn(`[警告] ${warning}`);
  }

  for (const error of report.errors) {
    console.error(`[错误] ${error}`);
  }
}

// =============================================================================
// Skill 主入口
// =============================================================================

export async function run(params: SkillParams): Promise<AgentReport> {
  // Task 21: Handle --schema-doc (output schema and exit)
  if (params.schemaDoc) {
    const doc = generateSchemaDoc();
    const report = createEmptyReport({ schemaDoc: true });
    report.output = doc;
    return report;
  }

  // 阶段 0: 参数校验与默认值填充
  reportPhaseStart(0, '参数校验中...');

  const validatedPath = validateProjectPath(params.projectPath);
  const validatedLanguage = validateLanguage(params.language);
  const validatedFormat = validateOutputFormat(params.outputFormat);
  const validatedSince = validateSince(params.since);

  const config = fillDefaults({
    ...params,
    projectPath: validatedPath,
    language: validatedLanguage,
    outputFormat: validatedFormat,
    since: validatedSince?.value,
  });

  // Task 20: Initialize debug mode
  const debugConfig: DebugConfig = {
    verbose: params.verbose ?? false,
    debugLogPath: params.debugLog,
    verboseTimestamps: params.verboseTimestamps ?? false,
  };
  initDebugMode(debugConfig);

  debugPhase1('Init', `项目路径: ${config.projectPath}`);
  debugPhase1('Init', `输出格式: ${config.outputFormat}`);
  if (config.language) debugPhase1('Init', `指定语言: ${config.language}`);
  if (validatedSince) debugPhase1('Init', `增量扫描: ${validatedSince.value} (${validatedSince.type})`);

  const report = createEmptyReport({
    projectPath: config.projectPath,
    language: config.language,
    outputFormat: config.outputFormat,
    excludeExports: config.excludeExports,
    excludeTypes: config.excludeTypes,
    perPackage: config.perPackage,
    includeTests: config.includeTests,
    crossPackage: config.crossPackage,
    since: validatedSince?.value,
    sinceType: validatedSince?.type,
    preset: params.preset,
  });

  // Task 18: Load framework rules (preset + .deadcode-rules.js)
  debugPhase1('Init', `加载框架规则... (preset: ${params.preset ?? 'none'})`);
  const frameworkRules = loadMergedRules(config.projectPath, params.preset);
  if (frameworkRules.entryFiles.length > 0) {
    debugPhase1('Init', `框架入口文件: ${frameworkRules.entryFiles.join(', ')}`);
  }
  if (frameworkRules.excludePatterns.length > 0) {
    debugPhase1('Init', `框架排除模式: ${frameworkRules.excludePatterns.join(', ')}`);
  }
  if (frameworkRules.suspiciousPatterns.length > 0) {
    debugPhase1('Init', `框架疑似模式: ${frameworkRules.suspiciousPatterns.length} 条`);
  }
  if (frameworkRules.decoratorWhitelist.length > 0) {
    debugPhase1('Init', `装饰器白名单: ${frameworkRules.decoratorWhitelist.join(', ')}`);
  }

  // Task 19: Initialize ignore manager
  debugPhase1('Init', `加载忽略配置...`);
  const ignoreManager = createIgnoreManager(config.projectPath);

  // 阶段 1: 跨语言工具链检测
  startTimer('toolchain-detection');
  reportPhaseStart(1, '检测工具链可用性...');
  const toolchains = detectToolchains();
  logToolchainStatus(toolchains);
  endTimer('toolchain-detection');

  // 阶段 2: 增量扫描配置
  const incrementalConfig = buildIncrementalConfig(
    config.projectPath,
    validatedSince?.value,
    validatedSince?.type
  );

  if (incrementalConfig) {
    console.error(
      `[信息] 增量扫描模式，范围：${incrementalConfig.since} 至今`
    );
    console.error(
      `[信息] 已发现 ${incrementalConfig.changedFiles.length} 个变更文件`
    );
  }

  // 阶段 3: 执行扫描流水线（Phase 1-3）
  // Phase 1 — 死代码扫描器
  startTimer('phase1-total');
  reportPhaseStart(1, '执行 Phase 1 — 死代码扫描器...');

  try {
    const scannerResult = await scanProject({
      projectPath: config.projectPath,
      excludePaths: [...config.excludePaths, ...frameworkRules.excludePatterns],
      excludeExports: config.excludeExports,
      excludeTypes: config.excludeTypes,
      languages: config.language ? [config.language] : undefined,
      perPackage: config.perPackage,
      includeTests: config.includeTests,
      entryFiles: frameworkRules.entryFiles,
    });

    endTimer('phase1-total');

    // Task 19: Apply ignore manager to filter out ignored items
    const beforeIgnoreCount = scannerResult.items.length;
    scannerResult.items = filterIgnoredItems(scannerResult.items, ignoreManager);
    const ignoredCount = beforeIgnoreCount - scannerResult.items.length;
    if (ignoredCount > 0) {
      debugPhase1('Ignore', `${ignoredCount} 项被忽略配置排除`);
      report.warnings.push(`忽略配置排除了 ${ignoredCount} 个条目`);
    }

    // Task 18: Apply framework suspicious patterns
    if (frameworkRules.suspiciousPatterns.length > 0) {
      for (const item of scannerResult.items) {
        if (item.confidence === 'high' && !item.confidenceReason) {
          for (const { regex, reason } of frameworkRules.suspiciousPatterns) {
            regex.lastIndex = 0;
            if (regex.test(item.name)) {
              item.confidence = 'medium';
              item.confidenceReason = reason as DeadCodeItem['confidenceReason'];
              debugPhase1('Framework', `${item.name} 匹配框架疑似模式: ${reason}`);
              break;
            }
          }
        }
      }
    }

    reportProgress(1, 1, 1, `扫描完成，发现 ${scannerResult.summary.totalItems} 个死代码项`);

    // Phase 1.5 -- Cross-package reference tracking (if enabled)
    if (config.crossPackage && scannerResult.items.length > 0) {
      reportPhaseStart(1.5, '执行跨包引用追踪...');
      try {
        const crossPackages = config.crossPackagePackages || [];
        annotateCrossPackageReferences(scannerResult.items, config.projectPath, crossPackages);
        const crossRefItems = scannerResult.items.filter(
          (item) => item.confidenceReason === 'cross_package_reference'
        );
        if (crossRefItems.length > 0) {
          report.warnings.push(
            `跨包引用追踪: ${crossRefItems.length} 项被其他包引用，置信度已降为 medium`
          );
        }
        reportProgress(1.5, 1, 1, `跨包引用追踪完成，${crossRefItems.length} 项被其他包引用`);
      } catch (error) {
        report.warnings.push(`跨包引用追踪失败: ${error}`);
      }
    }

    report.phases.push({
      phase: 1,
      status: 'success',
      message: `扫描完成，发现 ${scannerResult.summary.totalItems} 个死代码项`,
      data: scannerResult,
    });

    if (scannerResult.errors.length > 0) {
      report.warnings.push(...scannerResult.errors);
    }

    // Report skipped files
    if (scannerResult.skippedFiles && scannerResult.skippedFiles.length > 0) {
      for (const skipped of scannerResult.skippedFiles) {
        report.warnings.push(`跳过文件 ${skipped.file}: ${skipped.reason}`);
      }
    }

    // Report warnings from scanner
    if (scannerResult.warnings && scannerResult.warnings.length > 0) {
      report.warnings.push(...scannerResult.warnings);
    }

    // Phase 2 — Git 考古模块
    if (scannerResult.summary.totalItems > 0) {
      reportPhaseStart(2, '执行 Phase 2 — Git 考古模块...');

      try {
        const phase2Result = await runPhase2(
          config.projectPath,
          scannerResult.items,
          validatedSince?.value
        );

        reportProgress(2, 1, 1, `Git 考古完成，追溯 ${phase2Result.traces.size} 项`);

        report.phases.push({
          phase: 2,
          status: phase2Result.isGitRepo ? 'success' : 'skipped',
          message: phase2Result.isGitRepo
            ? `Git 考古完成，追溯 ${phase2Result.traces.size} 项`
            : '非 Git 仓库，跳过 Git 考古',
          data: phase2Result,
        });

        if (phase2Result.warnings.length > 0) {
          report.warnings.push(...phase2Result.warnings);
        }
        if (phase2Result.errors.length > 0) {
          report.warnings.push(...phase2Result.errors);
        }

        // Phase 3 — 墓志铭生成器
        reportPhaseStart(3, '执行 Phase 3 — 墓志铭生成器...');
        const phase3Result = runPhase3(scannerResult.items, phase2Result);

        reportProgress(3, 1, 1, `墓志铭生成完成，${phase3Result.entries.length} 条记录`);

        report.phases.push({
          phase: 3,
          status: 'success',
          message: `墓志铭生成完成，${phase3Result.entries.length} 条记录`,
        });

        if (phase3Result.warnings.length > 0) {
          report.warnings.push(...phase3Result.warnings);
        }

        // Format report with Phase 3 data
        let reportContent = generateReport(
          scannerResult,
          phase2Result,
          phase3Result,
          config.outputFormat
        );

        // Task 21: Add schema version header
        const versionHeader = generateVersionHeader(config.outputFormat);
        if (config.outputFormat === 'html') {
          // Insert meta tag into <head>
          reportContent = reportContent.replace('<head>', `<head>\n  ${versionHeader}`);
        } else {
          // Markdown: prepend version header
          reportContent = versionHeader + '\n\n' + reportContent;
        }

        report.output = reportContent;
      } catch (error) {
        report.phases.push({
          phase: 2,
          status: 'failed',
          message: `Git 考古失败: ${error}`,
        });
        report.warnings.push(`Phase 2 Git 考古失败: ${error}`);
        // Fallback: Phase 3 with empty traces
        const emptyPhase2: Phase2Result = {
          traces: new Map(),
          warnings: [],
          errors: [`Git 考古失败: ${error}`],
          isGitRepo: false,
        };
        const phase3Result = runPhase3(scannerResult.items, emptyPhase2);
        report.phases.push({
          phase: 3,
          status: 'success',
          message: `墓志铭生成完成（简化模式），${phase3Result.entries.length} 条记录`,
        });
        let fallbackReport = generateReport(
          scannerResult,
          emptyPhase2,
          phase3Result,
          config.outputFormat
        );
        const fallbackVersionHeader = generateVersionHeader(config.outputFormat);
        if (config.outputFormat === 'html') {
          fallbackReport = fallbackReport.replace('<head>', `<head>\n  ${fallbackVersionHeader}`);
        } else {
          fallbackReport = fallbackVersionHeader + '\n\n' + fallbackReport;
        }
        report.output = fallbackReport;
      }
    } else {
      report.phases.push({
        phase: 2,
        status: 'skipped',
        message: '无死代码项，跳过 Phase 2',
      });
      report.output = '## 扫描结果\n\n未发现死代码。';
    }
  } catch (error) {
    report.phases.push({
      phase: 1,
      status: 'failed',
      message: `扫描失败: ${error}`,
    });
    report.errors.push(`Phase 1 扫描失败: ${error}`);
  }

  return finalizeReport(report);
}

// =============================================================================
// CLI 入口
// =============================================================================

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
用法: dead-code-cemetery <projectPath> [options]

参数:
  projectPath              项目根目录的绝对路径（必填）

选项:
  --language <lang>        指定编程语言 (javascript|typescript|python|go|rust)
  --exclude-paths <paths>  额外排除的路径列表（逗号分隔）
  --output-format <fmt>    输出格式 (markdown|html，默认 markdown)
  --output-path <path>     报告输出文件路径
  --since <ref>            增量扫描的起始时间点（commit hash 或日期）
  --exclude-exports        排除所有导出项（适用于库项目）
  --exclude-types          排除未使用的类型定义
  --per-package            对 Monorepo 的每个子包输出独立报告
  --include-tests          包含测试文件中的死代码检测（默认跳过测试文件）
  --cross-package [pkgs]   启用跨包引用追踪（可选逗号分隔的包列表）
  --no-cache               强制全量扫描，不使用缓存
  --clear-cache            清理缓存文件并退出
  --stream                 流式输出模式（JSON Lines 格式）
  --interactive            生成交互式 HTML 报告（仅 html 格式）
  --ide-config             生成 .deadcode.json IDE 配置文件
  --revival-period <p>     复活预警检测时间范围（如 3months, 2weeks）
  --preset <name>          使用框架预设规则 (${VALID_PRESETS.join('|')})
  --verbose, -v            输出详细调试信息到 stderr
  --debug-log <path>       将调试日志写入指定文件（JSON Lines 格式）
  --verbose-timestamps     调试输出中包含时间戳
  --output-version <ver>   指定输出格式版本（如 v1.0）
  --schema-doc             输出 JSON Schema 格式的输出格式文档
  --help, -h               显示帮助信息
`);
    process.exit(0);
  }

  const projectPath = args[0];

  if (!projectPath) {
    console.error('错误：缺少必填参数 projectPath');
    console.error('使用 --help 查看帮助信息');
    process.exit(1);
  }

  const params: SkillParams = { projectPath };

  for (let i = 1; i < args.length; i++) {
    switch (args[i]) {
      case '--language':
        params.language = args[++i] as SupportedLanguage;
        break;
      case '--exclude-paths':
        params.excludePaths = args[++i]?.split(',').map((p) => p.trim());
        break;
      case '--output-format':
        params.outputFormat = args[++i] as OutputFormat;
        break;
      case '--output-path':
        params.outputPath = args[++i];
        break;
      case '--since':
        params.since = args[++i];
        break;
      case '--exclude-exports':
        params.excludeExports = true;
        break;
      case '--exclude-types':
        params.excludeTypes = true;
        break;
      case '--per-package':
        params.perPackage = true;
        break;
      case '--include-tests':
        params.includeTests = true;
        break;
      case '--cross-package':
        params.crossPackage = true;
        // Check if next arg is a comma-separated package list (not another flag)
        if (args[i + 1] && !args[i + 1].startsWith('--')) {
          params.crossPackagePackages = args[++i].split(',').map((p) => p.trim()).filter(Boolean);
        }
        break;
      // Task 11: Cache management
      case '--no-cache':
        params.noCache = true;
        break;
      case '--clear-cache':
        params.clearCache = true;
        break;
      // Task 13: Stream output
      case '--stream':
        params.stream = true;
        break;
      // Task 14: Interactive HTML
      case '--interactive':
        params.interactive = true;
        break;
      // Task 15: IDE integration
      case '--ide-config':
        params.ideConfig = true;
        break;
      // Task 16: Revival warning
      case '--revival-period':
        params.revivalPeriod = args[++i];
        break;
      // Task 18: Framework rules
      case '--preset':
        params.preset = args[++i];
        break;
      // Task 20: Debug mode
      case '--verbose':
      case '-v':
        params.verbose = true;
        break;
      case '--debug-log':
        params.debugLog = args[++i];
        break;
      case '--verbose-timestamps':
        params.verboseTimestamps = true;
        break;
      // Task 21: Versioned output
      case '--output-version':
        params.outputVersion = args[++i];
        break;
      case '--schema-doc':
        params.schemaDoc = true;
        break;
      default:
        console.error(`未知参数: ${args[i]}`);
        process.exit(1);
    }
  }

  // Task 21: Handle --output-version validation
  if (params.outputVersion) {
    const version = selectVersion(params.outputVersion);
    if (!version) {
      console.error(`错误：不支持的输出版本 "${params.outputVersion}"`);
      console.error(`支持的版本: ${formatVersion(CURRENT_VERSION)}`);
      process.exit(1);
    }
  }

  const report = await run(params);
  outputReport(report, params.outputPath);

  if (report.status === 'failed') {
    process.exit(1);
  }
}

// Only run main() when executed directly, not when imported as a module
const isDirectExecution =
  !process.env.VITEST &&
  process.argv[1] &&
  (process.argv[1].endsWith('index.ts') ||
   process.argv[1].endsWith('index.js') ||
   process.argv[1].endsWith('index.mjs'));

if (isDirectExecution) {
  main().catch((error) => {
    console.error(`致命错误: ${error}`);
    process.exit(1);
  });
}
