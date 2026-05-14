# dead-code-cemetery 目录结构重构计划

## 一、重构目标

将扁平化的项目结构重构为清晰的分层目录结构，确保功能不受影响。

## 二、当前状态分析

### 2.1 当前目录结构
```
dead-code-cemetery/
├── skill.json, package.json, tsconfig.json, README.md, .gitignore
├── index.ts (入口)
├── 22 个 .ts 源文件（根目录扁平）
├── 14 个 .test.ts 测试文件（与源文件混杂）
├── docs/, test-fixtures/, test-project/
└── vitest.config.ts
```

### 2.2 核心依赖关系
- `js-ts-scanner.ts` 定义 `DeadCodeItem` 类型，被 10 个模块依赖
- `main-scanner.ts` 是协调中心，导入几乎所有模块
- 语言扫描器模块高度独立，只依赖 `DeadCodeItem` 类型
- 报告生成链：`git-archaeology.ts` → `epitaph-generator.ts` → `report-generator.ts`

## 三、目标目录结构

```
dead-code-cemetery/
├── skill.json                    # Skill 配置（根目录保留）
├── package.json                  # 项目配置（根目录保留）
├── tsconfig.json                 # TypeScript 配置（根目录保留）
├── vitest.config.ts              # 测试配置（根目录保留）
├── README.md                     # 文档（根目录保留）
├── .gitignore                    # Git 忽略（根目录保留）
│
├── src/                          # 源码目录
│   ├── index.ts                  # 入口文件
│   ├── types.ts                  # 核心类型定义（从 js-ts-scanner 提取）
│   ├── main-scanner.ts           # 主扫描器
│   │
│   ├── scanners/                 # 语言扫描器
│   │   ├── index.ts              # 统一导出
│   │   ├── js-ts-scanner.ts
│   │   ├── python-scanner.ts
│   │   ├── go-scanner.ts
│   │   ├── rust-scanner.ts
│   │   ├── java-scanner.ts
│   │   ├── csharp-scanner.ts
│   │   ├── kotlin-scanner.ts
│   │   ├── swift-scanner.ts
│   │   └── regex-scanner.ts
│   │
│   ├── analyzers/                # 分析器
│   │   ├── index.ts
│   │   ├── data-flow-analyzer.ts
│   │   ├── cross-package-tracker.ts
│   │   ├── suspicious-detector.ts
│   │   ├── language-detector.ts
│   │   └── entry-detector.ts
│   │
│   ├── git/                      # Git 相关
│   │   ├── index.ts
│   │   └── git-archaeology.ts
│   │
│   ├── reporters/                # 报告生成
│   │   ├── index.ts
│   │   ├── epitaph-generator.ts
│   │   ├── report-generator.ts
│   │   ├── interactive-report.ts
│   │   └── stream-output.ts
│   │
│   ├── config/                   # 配置管理
│   │   ├── index.ts
│   │   ├── framework-rules.ts
│   │   └── ignore-manager.ts
│   │
│   ├── performance/              # 性能优化
│   │   ├── index.ts
│   │   ├── cache-manager.ts
│   │   ├── parallel-scanner.ts
│   │   └── parallel-worker.ts
│   │
│   └── utils/                    # 工具函数
│       ├── index.ts
│       ├── debug-mode.ts
│       ├── schema-version.ts
│       ├── revival-warning.ts
│       ├── test-file-handler.ts
│       └── ide-integration.ts
│
├── tests/                        # 测试目录
│   ├── unit/                     # 单元测试
│   │   ├── main-scanner.test.ts
│   │   ├── js-ts-scanner.test.ts
│   │   ├── language-detector.test.ts
│   │   ├── entry-detector.test.ts
│   │   ├── framework-rules.test.ts
│   │   ├── ignore-manager.test.ts
│   │   ├── data-flow-analyzer.test.ts
│   │   ├── cross-package-tracker.test.ts
│   │   ├── suspicious-detector.test.ts
│   │   ├── git-archaeology.test.ts
│   │   ├── epitaph-generator.test.ts
│   │   ├── report-generator.test.ts
│   │   ├── regex-scanner.test.ts
│   │   ├── cache-manager.test.ts
│   │   ├── debug-mode.test.ts
│   │   └── schema-version.test.ts
│   │
│   └── integration/              # 集成测试
│       ├── integration.test.ts
│       └── new-features-integration.test.ts
│
├── docs/                         # 文档目录
│   └── dead-code-cemetery.md
│
└── fixtures/                     # 测试固件
    ├── dead-sample/
    └── test-project/
```

## 四、实施步骤

### 步骤 1：创建目录结构
创建 `src/` 及其子目录、`tests/` 及其子目录、`fixtures/` 目录。

### 步骤 2：提取类型定义
从 `js-ts-scanner.ts` 中提取 `DeadCodeItem` 及相关类型到 `src/types.ts`。

### 步骤 3：移动源文件到 src/ 子目录
按功能模块移动文件：
- `scanners/`: 9 个语言扫描器
- `analyzers/`: 5 个分析器
- `git/`: git-archaeology.ts
- `reporters/`: 5 个报告相关
- `config/`: 3 个配置相关
- `performance/`: 3 个性能相关
- `utils/`: 6 个工具函数

### 步骤 4：移动测试文件到 tests/
- 单元测试 → `tests/unit/`
- 集成测试 → `tests/integration/`

### 步骤 5：移动测试固件
`test-fixtures/` → `fixtures/dead-sample/`
`test-project/` → `fixtures/test-project/`

### 步骤 6：更新所有 import 路径
更新所有 `.ts` 文件中的 import 语句，使用新的相对路径。

### 步骤 7：更新配置文件
- `tsconfig.json`: 更新 `rootDir`、`include`、`exclude`
- `package.json`: 更新 `main`、添加 `exports`
- `vitest.config.ts`: 更新测试文件路径、覆盖率配置

### 步骤 8：创建索引文件
为每个子目录创建 `index.ts` 统一导出。

### 步骤 9：验证功能
运行 `npm run build` 和 `npm test` 确保功能正常。

## 五、Import 路径映射表

### 5.1 核心类型导入
```typescript
// 旧路径
import { DeadCodeItem } from './js-ts-scanner.js';

// 新路径
import { DeadCodeItem } from './types.js';
// 或从子目录
import { DeadCodeItem } from '../types.js';
```

### 5.2 扫描器导入（main-scanner.ts）
```typescript
// 旧路径
import { scanJsTs } from './js-ts-scanner.js';
import { scanPython } from './python-scanner.js';

// 新路径
import { scanJsTs, scanPython, scanGo, ... } from './scanners/index.js';
```

### 5.3 分析器导入
```typescript
// 旧路径
import { detectLanguages } from './language-detector.js';
import { detectEntryFiles } from './entry-detector.js';

// 新路径
import { detectLanguages, detectEntryFiles } from './analyzers/index.js';
```

## 六、配置文件更新

### 6.1 tsconfig.json
```json
{
  "compilerOptions": {
    "rootDir": "./src",
    "outDir": "./dist",
    // ... 其他配置保持不变
  },
  "include": ["src/**/*.ts"],
  "exclude": ["node_modules", "dist", "tests", "fixtures"]
}
```

### 6.2 package.json
```json
{
  "main": "./dist/index.js",
  "exports": {
    ".": "./dist/index.js"
  },
  "types": "./dist/index.d.ts"
}
```

### 6.3 vitest.config.ts
```typescript
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['node_modules', 'dist', 'fixtures'],
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/**/index.ts', 'tests/**'],
    },
  },
})
```

## 七、风险与缓解措施

| 风险 | 影响 | 缓解措施 |
|------|------|---------|
| Import 路径遗漏 | 编译失败 | 逐步移动，每步验证编译 |
| 测试路径错误 | 测试失败 | 更新 vitest.config.ts，验证测试运行 |
| 类型提取不完整 | 类型错误 | 仔细检查 js-ts-scanner.ts 的所有导出 |
| 相对路径层级错误 | 运行时错误 | 使用 TypeScript 编译器检查 |

## 八、验证清单

- [ ] `npm run build` 编译成功
- [ ] `npm test` 所有测试通过
- [ ] 功能测试：运行 skill 扫描示例项目
- [ ] 检查生成的报告格式正确
- [ ] 验证 CLI 参数解析正常

## 九、回滚方案

如果重构出现问题，可以通过 Git 回滚到重构前的状态。建议在重构前创建备份分支。

## 十、预计工作量

| 步骤 | 文件数 | 预计时间 |
|------|--------|---------|
| 创建目录结构 | - | 1 分钟 |
| 提取类型定义 | 1 | 2 分钟 |
| 移动源文件 | 22 | 3 分钟 |
| 移动测试文件 | 14 | 2 分钟 |
| 移动测试固件 | 2 目录 | 1 分钟 |
| 更新 import 路径 | ~40 | 10 分钟 |
| 更新配置文件 | 3 | 2 分钟 |
| 创建索引文件 | 7 | 3 分钟 |
| 验证功能 | - | 5 分钟 |
| **总计** | ~90 处修改 | ~30 分钟 |
