# Dead Code Cemetery — 技术文档

> 死代码墓地：将死代码检测与 Git 历史考古结合，以叙事化的「墓志铭」报告呈现，让开发者在删除前真正理解每段死代码的前世今生。

---

## 目录

1. [项目概述](#项目概述)
2. [架构设计](#架构设计)
3. [核心模块详解](#核心模块详解)
4. [三阶段扫描流程](#三阶段扫描流程)
5. [多语言扫描器](#多语言扫描器)
6. [高级功能](#高级功能)
7. [配置参数](#配置参数)
8. [输出格式](#输出格式)
9. [缓存与增量扫描](#缓存与增量扫描)
10. [IDE 集成](#ide-集成)
11. [开发与测试](#开发与测试)
12. [性能优化](#性能优化)

---

## 项目概述

### 定位

Dead Code Cemetery 是一个面向 OpenClaw Skill 生态的**死代码检测与分析工具**。与传统 Linter 不同，它不仅标记未使用的代码，还深入 Git 历史，还原每段死代码的「前世今生」，最终生成叙事化的墓志铭报告。

### 核心差异

| 能力 | 传统 Linter | Dead Code Cemetery |
|------|------------|-------------------|
| 死代码检测 | ✅ 语法级 | ✅ 语义级 + 跨包追踪 |
| Git 历史关联 | ❌ | ✅ 考古级分析 |
| 叙事化报告 | ❌ | ✅ 墓志铭风格 |
| 多语言支持 | 单语言 | 9 种语言 |
| 增量扫描 | ❌ | ✅ 缓存 + 变更检测 |
| IDE 集成 | 基础 | ✅ 配置文件 + 清理脚本 |
| 复活预警 | ❌ | ✅ 时间窗口检测 |
| Monorepo 支持 | ❌ | ✅ 跨包引用分析 |

### 技术栈

- **运行时**: Node.js >= 18.0.0
- **语言**: TypeScript 5.0+ (ESM)
- **构建**: tsc
- **测试**: Vitest
- **核心依赖**: simple-git (Git 操作)

---

## 架构设计

### 模块依赖关系

```
index.ts (入口 & CLI)
├── main-scanner.ts (Phase 1: 死代码扫描)
│   ├── language-detector.ts (语言检测)
│   ├── entry-detector.ts (入口文件检测)
│   ├── js-ts-scanner.ts (JS/TS 扫描器)
│   ├── python-scanner.ts (Python 扫描器)
│   ├── go-scanner.ts (Go 扫描器)
│   ├── rust-scanner.ts (Rust 扫描器)
│   ├── java-scanner.ts (Java 扫描器)
│   ├── csharp-scanner.ts (C# 扫描器)
│   ├── kotlin-scanner.ts (Kotlin 扫描器)
│   ├── swift-scanner.ts (Swift 扫描器)
│   ├── regex-scanner.ts (通用正则扫描器)
│   ├── suspicious-detector.ts (可疑代码检测)
│   ├── test-file-handler.ts (测试文件处理)
│   └── framework-rules.ts (框架规则预设)
├── git-archaeology.ts (Phase 2: Git 考古)
├── epitaph-generator.ts (Phase 3: 墓志铭生成)
├── report-generator.ts (报告生成)
├── interactive-report.ts (交互式 HTML 报告)
├── cross-package-tracker.ts (跨包追踪)
├── data-flow-analyzer.ts (数据流分析)
├── cache-manager.ts (缓存管理)
├── stream-output.ts (流式输出)
├── ide-integration.ts (IDE 集成)
├── revival-warning.ts (复活预警)
├── ignore-manager.ts (忽略规则管理)
├── schema-version.ts (版本化输出)
├── debug-mode.ts (调试模式)
├── parallel-scanner.ts (并行扫描)
│   └── parallel-worker.ts (扫描 Worker)
└── schema-version.ts (Schema 版本管理)
```

### 数据流

```
用户参数 → index.ts
    ↓
Phase 1: main-scanner.ts
    → language-detector.ts (检测语言)
    → entry-detector.ts (找到入口文件)
    → [language]-scanner.ts (扫描死代码)
    → cross-package-tracker.ts (跨包分析)
    → data-flow-analyzer.ts (数据流追踪)
    → suspicious-detector.ts (标记可疑项)
    → framework-rules.ts (应用框架规则)
    → ignore-manager.ts (过滤忽略项)
    ↓
Phase 2: git-archaeology.ts
    → 读取 Git blame/log 历史
    → 关联死代码与历史变更
    ↓
Phase 3: epitaph-generator.ts
    → 结合扫描结果 + Git 历史
    → 生成叙事化墓志铭
    ↓
输出层:
    → report-generator.ts (Markdown/HTML 报告)
    → interactive-report.ts (交互式 HTML)
    → stream-output.ts (JSON Lines 流式)
    → ide-integration.ts (IDE 配置 + 清理脚本)
    → revival-warning.ts (复活预警)
```

---

## 核心模块详解

### 1. index.ts — 入口与调度

主入口文件，负责：
- 参数解析与验证（projectPath 必填）
- 三阶段扫描流程的编排调度
- 缓存读写与增量扫描判断
- 输出模式选择（标准/流式/交互式）
- 错误处理与退出码管理

关键函数：
- `main(params: SkillParams)`: 主流程入口
- `validateParams()`: 参数校验
- `selectOutputMode()`: 输出模式决策

### 2. main-scanner.ts — Phase 1 核心扫描

负责第一阶段的死代码检测，协调所有语言扫描器：

```typescript
interface ScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  languages?: SupportedLanguage[];
  timeout?: number;
  maxFileSize?: number;
  entryFiles?: string[];
  perPackage?: boolean;
  includeTests?: boolean;
}

interface ScanResult {
  items: TestDeadCodeItem[];
  summary: {
    totalItems: number;
    unusedFunctions: number;
    unusedVariables: number;
    unusedFiles: number;
    deadBranches: number;
    deprecatedConfigs: number;
    filesScanned: number;
    languagesDetected: SupportedLanguage[];
    errors: string[];
    testFileStats?: TestFileStats;
  };
  errors: string[];
  skippedFiles: { file: string; reason: string }[];
  warnings: string[];
}
```

扫描流程：
1. `detectLanguages()` — 检测项目使用的编程语言
2. `detectEntryFiles()` — 识别入口文件（避免误报）
3. 按语言分派到对应扫描器
4. `markSuspiciousDeadCode()` — 标记可能误报的可疑项
5. `filterTestDeadCode()` — 处理测试文件中的死代码
6. 汇总结果，生成 `ScanResult`

### 3. git-archaeology.ts — Phase 2 Git 考古

深入 Git 历史，为每段死代码挖掘变更记录：

核心能力：
- **Git Blame 分析**: 追溯每行死代码的最后修改者与时间
- **提交历史挖掘**: 查找与死代码相关的历史提交
- **时间线重建**: 构建代码从创建→活跃→废弃的完整时间线
- **关联变更检测**: 识别导致代码变为死代码的关键 commit

输出 `Phase2Result`，为墓志铭生成提供历史素材。

### 4. epitaph-generator.ts — Phase 3 墓志铭生成

将扫描结果与 Git 历史融合，生成叙事化报告：

墓志铭包含：
- **铭文 (Epitaph)**: 一句话概括死代码的「死因」
- **生平 (Biography)**: 代码从创建到废弃的故事
- **哀悼者 (Mourners)**: 最后触碰过这段代码的开发者
- **纪念日 (Memorial Date)**: 代码最后一次被修改的日期
- **复活概率 (Revival Chance)**: 基于历史模式评估复活可能性

### 5. cross-package-tracker.ts — 跨包追踪

针对 Monorepo 的跨包引用分析：
- 构建包间依赖图
- 识别跨包导出但未被任何包使用的代码
- 支持 `perPackage` 模式，为每个子包生成独立报告
- 检测循环依赖中的死代码

### 6. data-flow-analyzer.ts — 数据流分析

通过静态数据流追踪，减少误报：
- 变量赋值→使用链追踪
- 函数参数流向分析
- 动态导入 (dynamic import) 追踪
- 装饰器/注解引用解析

---

## 三阶段扫描流程

### Phase 1: 死代码检测

```
项目目录 → 语言检测 → 入口文件发现 → 语言扫描器 → 可疑标记 → 测试过滤 → ScanResult
```

检测类型：
- **未使用函数**: 定义但从未调用的函数
- **未使用变量**: 声明但从未引用的变量
- **未使用文件**: 没有被任何文件 import 的模块
- **死分支**: 永远不会执行的代码分支
- **废弃配置**: 已弃用的配置项

### Phase 2: Git 考古

```
ScanResult → Git Blame → 提交历史 → 时间线重建 → Phase2Result
```

为每个死代码项附加：
- 最后修改者 (author)
- 最后修改时间 (lastModified)
- 相关提交 (relatedCommits)
- 废弃时间估算 (abandonDate)
- 变更频率历史 (changeFrequency)

### Phase 3: 墓志铭生成

```
ScanResult + Phase2Result → 叙事化渲染 → 墓志铭报告
```

---

## 多语言扫描器

### 支持语言矩阵

| 语言 | 扫描器 | 检测方式 | 特殊支持 |
|------|--------|----------|----------|
| JavaScript | js-ts-scanner.ts | AST 解析 | ESM/CJS, JSX |
| TypeScript | js-ts-scanner.ts | AST 解析 | 类型引用, 泛型, 装饰器 |
| Python | python-scanner.ts | AST + 正则 | 装饰器, type hints |
| Go | go-scanner.ts | AST + 正则 | 导出规则, 接口实现 |
| Rust | rust-scanner.ts | 正则 + 语法 | 宏, trait 实现 |
| Java | java-scanner.ts | 正则 + 语法 | 注解, 反射调用 |
| C# | csharp-scanner.ts | 正则 + 语法 | 属性, LINQ, Unity |
| Kotlin | kotlin-scanner.ts | 正则 + 语法 | 伴生对象, 扩展函数 |
| Swift | swift-scanner.ts | 正则 + 语法 | Protocol, Extension |

### 扫描器统一接口

所有语言扫描器遵循统一的输出格式：

```typescript
interface DeadCodeItem {
  id: string;
  type: 'unused_function' | 'unused_variable' | 'unused_file' | 'deprecated_config' | 'dead_branch';
  name: string;
  file: string;
  startLine: number;
  endLine: number;
  lineCount: number;
  confidence: 'high' | 'medium';
  confidenceReason?: string;
  codeSnippet: string;
  referencedBy: string[];
  references: string[];
}
```

### 通用正则扫描器 (regex-scanner.ts)

为不支持完整 AST 的语言提供正则表达式扫描：
- 基于语言的规则模板
- 导入/导出模式匹配
- 函数/变量声明识别
- 可扩展的正则规则集

---

## 高级功能

### 框架规则预设 (framework-rules.ts)

内置常见框架的误报消除规则：

```
VALID_PRESETS = ['nextjs', 'nestjs', 'angular', 'vue', 'react', 'express', 'fastapi', 'django', 'spring-boot']
```

每个预设定义：
- 框架特定的入口文件（如 `main.tsx`, `app.vue`）
- 隐式引用模式（如 React 的 JSX 编译、装饰器注入）
- 排除路径规则
- 动态导入识别规则

### 复活预警 (revival-warning.ts)

检测最近被「复活」的死代码：
- 基于 `revivalPeriod` 参数指定时间窗口
- 对比缓存结果，识别状态从「死」→「活」的代码
- 防止误删正在被重新启用的代码

### 并行扫描 (parallel-scanner.ts)

利用 Worker 线程加速大项目扫描：
- 自动检测 CPU 核心数
- 按文件分片，分配给 Worker 并行处理
- 结果合并与去重
- 支持超时控制

### 忽略规则管理 (ignore-manager.ts)

支持多种忽略配置来源：
- `.deadcodeignore` 文件（类似 .gitignore 语法）
- `package.json` 中的 `deadcode` 配置
- 命令行 `excludePaths` 参数
- 三者合并，优先级：命令行 > .deadcodeignore > package.json

### 调试模式 (debug-mode.ts)

详细的调试输出：
- 每阶段耗时统计
- 扫描器内部决策过程
- 缓存命中/未命中日志
- 可选输出到文件 (`debugLog`)

### Schema 版本管理 (schema-version.ts)

确保输出格式向后兼容：
- 当前版本 `CURRENT_VERSION`
- 版本选择 (`outputVersion`)
- Schema 文档生成 (`schemaDoc`)
- 版本迁移支持

---

## 配置参数

### 完整参数列表

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `projectPath` | string | ✅ | - | 项目根目录绝对路径 |
| `language` | enum | ❌ | 自动检测 | 指定扫描语言 |
| `excludePaths` | string[] | ❌ | [] | 额外排除路径 |
| `outputFormat` | enum | ❌ | markdown | 输出格式 (markdown/html) |
| `outputPath` | string | ❌ | stdout | 报告输出文件路径 |
| `since` | string | ❌ | - | 增量扫描起始点 (commit/日期) |
| `excludeExports` | boolean | ❌ | false | 排除导出项（库项目适用） |
| `excludeTypes` | boolean | ❌ | false | 排除未使用类型定义 |
| `perPackage` | boolean | ❌ | false | Monorepo 子包独立报告 |
| `includeTests` | boolean | ❌ | false | 包含测试文件中的死代码检测 |
| `crossPackage` | boolean | ❌ | false | 启用跨包引用追踪 |
| `crossPackagePackages` | string[] | ❌ | - | 跨包追踪的包列表 |
| `noCache` | boolean | ❌ | false | 禁用缓存，全量扫描 |
| `clearCache` | boolean | ❌ | false | 清理缓存后退出 |
| `stream` | boolean | ❌ | false | JSON Lines 流式输出 |
| `interactive` | boolean | ❌ | false | 交互式 HTML 报告 |
| `ideConfig` | boolean | ❌ | false | 生成 IDE 配置文件 |
| `revivalPeriod` | string | ❌ | - | 复活预警时间窗口 |
| `preset` | string | ❌ | - | 框架预设规则 |
| `verbose` | boolean | ❌ | false | 输出详细调试信息 |
| `debugLog` | string | ❌ | - | 调试日志输出文件路径 |
| `verboseTimestamps` | boolean | ❌ | false | 调试输出包含时间戳 |
| `outputVersion` | string | ❌ | - | 指定输出格式版本 |
| `schemaDoc` | boolean | ❌ | false | 输出 JSON Schema 文档 |

### 使用示例

```bash
# 基础扫描
npx dead-code-cemetery --projectPath /path/to/project

# 指定语言 + HTML 输出
npx dead-code-cemetery --projectPath ./my-app --language typescript --outputFormat html

# 增量扫描 + 交互式报告
npx dead-code-cemetery --projectPath ./my-app --since abc1234 --interactive

# Monorepo 跨包分析 + IDE 配置
npx dead-code-cemetery --projectPath ./monorepo --perPackage --ideConfig

# 流式输出（CI/CD 集成）
npx dead-code-cemetery --projectPath ./project --stream --outputFormat markdown

# 使用框架预设
npx dead-code-cemetery --projectPath ./react-app --preset react

# 跨包引用追踪
npx dead-code-cemetery --projectPath ./monorepo --crossPackage

# 调试模式
npx dead-code-cemetery --projectPath ./project --verbose --debugLog debug.jsonl
```

---

## 输出格式

### Markdown 报告

```markdown
# 🪦 死代码墓地 — 项目扫描报告

## 扫描概要
- 扫描时间: 2026-05-14T13:55:00+08:00
- 扫描文件: 234
- 死代码项: 17
- 语言: TypeScript, Python

## 🪦 墓志铭

### handleLegacyAuth()
> "曾经守护着每一个登录请求，直到 OAuth 来接管了它的职责"

- **文件**: src/auth/legacy.ts:42
- **类型**: 未使用函数
- **置信度**: high
- **最后修改**: 2025-11-03 by 张三
- **废弃于**: ~6个月前
- **复活概率**: 低

---
...
```

### HTML 报告

标准 HTML 格式，支持：
- 语法高亮
- 折叠/展开
- 按类型/置信度/文件过滤

### 交互式 HTML 报告

完整的 SPA 风格交互式报告：
- 虚拟滚动（大数据量友好）
- 实时搜索/过滤/排序
- 代码预览弹窗
- 统计图表

### JSON Lines 流式输出

```
{"type":"progress","phase":1,"message":"Scanning TypeScript files..."}
{"type":"item","data":{"type":"function","name":"oldHelper","filePath":"src/utils.ts","lineNumber":23}}
{"type":"summary","data":{"totalItems":17,"filesScanned":234}}
```

---

## 缓存与增量扫描

### 缓存机制 (cache-manager.ts)

- **缓存位置**: `<project>/.deadcode-cache/`
- **缓存内容**: 上次扫描结果 + 文件哈希
- **缓存键**: 项目路径 + 排除规则哈希
- **增量检测**: 对比文件哈希，仅重新扫描变更文件
- **缓存验证**: 启动时校验缓存完整性
- **缓存合并**: 增量结果与缓存结果合并

### 缓存操作

```bash
# 默认使用缓存（增量扫描）
npx dead-code-cemetery --projectPath ./project

# 强制全量扫描
npx dead-code-cemetery --projectPath ./project --noCache

# 清理缓存
npx dead-code-cemetery --projectPath ./project --clearCache
```

---

## IDE 集成

### 生成的配置文件

`.deadcode.json` — IDE 可以读取的配置文件：

```json
{
  "version": 1,
  "deadCode": [
    {
      "type": "function",
      "name": "oldHelper",
      "filePath": "src/utils.ts",
      "lineNumber": 23,
      "confidence": "high",
      "suggestion": "delete"
    }
  ],
  "ignorePatterns": ["**/*.test.ts", "**/*.spec.ts"]
}
```

### 清理脚本

自动生成清理脚本（`cleanup-dead-code.sh`），包含：
- 所有高置信度死代码的删除命令
- 低置信度项的注释标记命令
- 安全确认步骤

---

## 开发与测试

### 构建

```bash
npm run build    # TypeScript 编译
npm start        # 运行（通过 ts-node）
```

### 测试

```bash
npm test         # 运行 Vitest 测试
```

测试覆盖：
- `index.test.ts` — 主流程集成测试
- `main-scanner.test.ts` — 扫描器单元测试
- `git-archaeology.test.ts` — Git 考古测试
- `epitaph-generator.test.ts` — 墓志铭生成测试
- `cross-package-tracker.test.ts` — 跨包追踪测试
- `data-flow-analyzer.test.ts` — 数据流分析测试
- `entry-detector.test.ts` — 入口检测测试
- `regex-scanner.test.ts` — 正则扫描测试
- `report-generator.test.ts` — 报告生成测试
- `suspicious-detector.test.ts` — 可疑检测测试
- `language-detector.test.ts` — 语言检测测试
- `framework-rules.test.ts` — 框架规则测试
- `ignore-manager.test.ts` — 忽略管理测试
- `schema-version.test.ts` — Schema 版本测试
- `debug-mode.test.ts` — 调试模式测试
- `integration.test.ts` — 端到端集成测试
- `new-features-integration.test.ts` — 新功能集成测试

### 测试数据

- `test-fixtures/dead-sample/` — 简单死代码样本
- `test-project/` — 完整模拟项目（含 main.ts, simple.ts, utils.ts）

---

## 性能优化

### 并行扫描

- 自动检测 CPU 核心数
- Worker 线程池处理文件扫描
- 按文件大小智能分片

### 增量扫描

- 文件哈希对比，跳过未变更文件
- 结果合并，保留历史分析

### 大文件处理

- `maxFileSize` 限制，跳过超大文件
- 流式读取，避免大文件内存溢出

### 超时控制

- 单文件扫描超时
- 整体扫描超时
- Worker 线程超时

---

## 文件清单

| 文件 | 行数 | 职责 |
|------|------|------|
| index.ts | ~739 | 入口 & 流程调度 |
| main-scanner.ts | ~752 | Phase 1 核心扫描 |
| git-archaeology.ts | ~704 | Phase 2 Git 考古 |
| epitaph-generator.ts | ~577 | Phase 3 墓志铭生成 |
| report-generator.ts | ~650 | 报告生成 |
| cross-package-tracker.ts | ~714 | 跨包追踪 |
| data-flow-analyzer.ts | ~494 | 数据流分析 |
| js-ts-scanner.ts | ~609 | JS/TS 扫描器 |
| python-scanner.ts | ~572 | Python 扫描器 |
| go-scanner.ts | ~323 | Go 扫描器 |
| rust-scanner.ts | ~392 | Rust 扫描器 |
| java-scanner.ts | ~310 | Java 扫描器 |
| csharp-scanner.ts | ~312 | C# 扫描器 |
| kotlin-scanner.ts | ~324 | Kotlin 扫描器 |
| swift-scanner.ts | ~348 | Swift 扫描器 |
| interactive-report.ts | ~506 | 交互式 HTML |
| cache-manager.ts | ~254 | 缓存管理 |
| stream-output.ts | ~193 | 流式输出 |
| ide-integration.ts | ~171 | IDE 集成 |
| revival-warning.ts | ~270 | 复活预警 |
| framework-rules.ts | ~546 | 框架规则 |
| ignore-manager.ts | ~359 | 忽略管理 |
| debug-mode.ts | ~196 | 调试模式 |
| schema-version.ts | ~248 | Schema 版本 |
| parallel-scanner.ts | ~319 | 并行扫描 |
| parallel-worker.ts | ~90 | 扫描 Worker |
| entry-detector.ts | ~289 | 入口检测 |
| language-detector.ts | ~249 | 语言检测 |
| regex-scanner.ts | ~407 | 正则扫描器 |
| suspicious-detector.ts | ~132 | 可疑检测 |
| test-file-handler.ts | ~408 | 测试文件处理 |
| types.ts | ~128 | 类型定义 |

---

_文档版本: 1.1.0 | 最后更新: 2026-05-14_
