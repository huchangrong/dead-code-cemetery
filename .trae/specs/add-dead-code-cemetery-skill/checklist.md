# Checklist

## Skill 运行时与集成
- [ ] Skill 在 Node.js >= 18 环境下可正常执行
- [ ] 依赖管理通过 package.json 实现，外部依赖仅限 TypeScript Compiler API 和 simple-git
- [ ] AI Agent 集成接口正确：Skill 可被 Agent 调用，报告内容可返回给 Agent
- [ ] 触发条件定义正确：代码清理/重构/技术债盘点等意图可触发 Skill
- [ ] 跨语言 AST 解析策略正确：Python 通过子进程调用系统 Python ast 模块；Go 通过子进程调用 go vet/go list；Rust 通过子进程调用 cargo metadata/rust-analyzer
- [ ] 工具链不可用时自动降级为通用正则扫描器并记录警告
- [ ] 项目路径异常处理正确：路径不存在或无权限时输出明确错误提示并终止（非零退出码）

## Skill 骨架与接口
- [ ] Skill 目录结构完整，包含 skill.json 配置文件、入口脚本 index.ts、package.json
- [ ] 输入参数 schema 定义完整（projectPath 必填、language、excludePaths、outputFormat、outputPath、since、excludeExports、excludeTypes、perPackage）
- [ ] 参数校验逻辑正确：projectPath 必须存在，不合法参数给出明确错误提示
- [ ] 默认值填充正确：outputFormat 默认 markdown，排除路径默认列表生效
- [ ] --since 参数类型检测正确：7-40位十六进制→commit hash，否则→日期字符串（new Date 解析），无效值报错
- [ ] 增量扫描模式正确：since 为 commit hash 用 `git diff --name-only <since>..HEAD`；since 为日期用 `git diff --name-only --since=<date>`；非 Git 仓库时输出错误提示并以全量模式执行；报告标注增量扫描范围

## Phase 1 — 死代码扫描
- [ ] 语言自动检测能通过 package.json / requirements.txt / go.mod / Cargo.toml 正确推断项目语言
- [ ] 多语言项目（同时存在多种配置文件）时，对每种语言分别使用对应扫描器
- [ ] Monorepo 结构识别正确：检测 `pnpm-workspace.yaml`/`lerna.json`/`package.json` 的 `workspaces` 字段；对每个子包独立扫描，子包间相互隔离；支持 `--per-package` 选项；Git 子模块视为独立仓库
- [ ] JS/TS 扫描器能识别未使用的函数、变量，正确处理 ES Module 和 CommonJS
- [ ] JS/TS 扫描器正确处理 re-export 模式（re-export 的符号不算当前文件的引用）
- [ ] JS/TS 扫描器正确处理 `.d.ts` 类型声明文件：未使用的类型声明标记为 `unused_variable`，导出但未使用标记 confidenceReason="exported_unused"
- [ ] Python 扫描器通过子进程调用系统 Python ast 模块，正确处理 `__init__.py` 导出和 `__all__`
- [ ] Python 扫描器正确处理装饰器模式（@app.route、@pytest.fixture 等标记为 confidence=medium confidenceReason="decorator_registration"）
- [ ] Python 扫描器在系统无 Python 时降级为通用正则扫描器
- [ ] Go 扫描器通过子进程调用 go vet/go list，正确处理大写开头即导出规则
- [ ] Go 扫描器对导出但未被同模块引用的符号标记为 confidence=medium confidenceReason="exported_unused"
- [ ] Go 扫描器在系统无 Go 工具链时降级为通用正则扫描器
- [ ] Rust 扫描器通过子进程调用 cargo metadata/rust-analyzer，正确处理 pub 可见性
- [ ] Rust 扫描器排除 `#[cfg(test)]` 标注的测试代码，尊重 `#[allow(dead_code)]` 标注
- [ ] Rust 扫描器在系统无 Rust 工具链时降级为通用正则扫描器
- [ ] 通用正则扫描器在不支持的语言或工具链不可用时降级工作，报告中标注置信度较低
- [ ] 死分支检测能识别多语言模式：JS/TS 的 `if (false)`/`if (0)`/`if (null)`/`if (undefined)`/`if ("")`/常量恒假；Python 的 `if False:`/`if 0:`/`if None:`/`if "":`；Go 的 `if false {`/`if 0 {`/`if nil {`；Rust 的 `if false {`/`if 0 {`/`Option::None`；条件编译指令如 `#ifdef DISABLED`/`#if 0`
- [ ] 废弃配置检测能识别注释掉的配置项、条件编译排除的代码块、标记为 deprecated 的配置
- [ ] 疑似死代码正确标记 confidence=medium + confidenceReason（dynamic_call/dynamic_import/global_registration）并附加 ⚠️ 警告
- [ ] 排除逻辑正确：默认排除 node_modules/vendor/dist/build/.git/__pycache__/.venv/target/bin，用户自定义排除路径追加生效
- [ ] 入口文件识别正确：优先读取项目配置（main/bin/entry_points），无配置时使用约定规则
- [ ] 排除项逻辑正确：默认排除测试辅助函数（测试文件定义：`*.test.ts`/`*.spec.ts`/*`_test.py`/*`_test.go` 或位于 `__tests__/`/`tests/`/`test/` 目录；辅助函数定义：测试文件内定义且仅被同文件测试块调用）和装饰器类（如 `@dataclass`/`@Entity`/`@Service` 等）；不默认排除但标记为疑似：装饰器注册的函数（`@app.route`/`@pytest.fixture` 等）标记 confidenceReason="decorator_registration"、导出但未使用标记 confidenceReason="exported_unused"；--exclude-exports 和 --exclude-types 选项生效
- [ ] 引用关系收集正确：每条死代码的 referencedBy 和 references 字段准确
- [ ] 代码摘要提取正确：每条死代码的 codeSnippet 字段包含前 3 行代码
- [ ] 扫描结果统一输出格式包含 id、type、name、file、startLine、endLine、lineCount、confidence、confidenceReason、codeSnippet、referencedBy、references 字段
- [ ] 不同 type 的字段映射正确：unused_file 的 name 为文件路径 startLine=1 endLine=文件总行数；deprecated_config 的 name 为配置键名；dead_branch 的 name 为条件表达式截断至50字符
- [ ] 解析错误处理正确：跳过无法解析的文件，记录警告，在报告末尾列出跳过的文件及原因，不中断扫描
- [ ] 二进制文件处理正确：跳过二进制文件（扩展名匹配 `.wasm`/`.so`/`.dll`/`.exe` 等，或内容含 NULL 字节 `\x00`），记录警告，不中断扫描
- [ ] 超大文件处理正确：单文件扫描超时（默认 60 秒），超时后跳过并降级为正则扫描，记录警告
- [ ] 空项目处理正确：输出提示信息，不生成报告
- [ ] 无死代码处理正确：输出祝贺信息

## Phase 2 — Git 考古
- [ ] 非 Git 仓库正确降级：跳过 Phase 2，报告中标注"Git 历史不可用"
- [ ] --since + 非Git仓库冲突处理正确：输出错误提示"增量扫描模式需要 Git 仓库"，以全量模式执行 Phase 1
- [ ] 函数级别历史追溯通过 `git log -S --source --all` 正确提取创建时间、作者、commit message
- [ ] 函数重命名检测正确：函数名消失但同 commit 出现新函数名时标记为"重命名迁移"，confidence 降为 medium
- [ ] 文件级别历史追溯通过 `git log --follow` 正确提取迁移史
- [ ] 变量级别历史追溯通过 `git log -S --source --all` 正确工作
- [ ] 变量名过短（≤2 字符）时追加文件路径限定以减少误匹配
- [ ] 废弃配置历史追溯通过 `git log -S "configKey" -- <configFilePath>` 正确工作
- [ ] 死分支历史追溯通过 `git log -L` 或 `git log -S` 正确工作
- [ ] 关键修改记录筛选正确：满足关键词/修改行数>30%/作者变更任一条件，最多保留 5 条
- [ ] 死亡时间判定正确：`git log -S --diff-filter=D` 找符号消失的 commit；符号从未消失则从死代码列表移除并记录警告；从未被引用的标记存活 0 天 + "出生即死亡"
- [ ] 死亡时间判定注意 -S 追踪字符串而非引用，通用名称需结合文件路径限定
- [ ] 存活天数计算正确（创建时间到死亡时间的天数差）
- [ ] "墓碑匠"归属逻辑正确：首选 `git log --format="%H %an" -S "symbolName" -- <filepath>` 找最早 commit 的作者；降级用 `git blame` 中出现最多的作者；不使用 --diff-filter=A
- [ ] 并发策略正确：最多 5 个并发任务，Git 命令使用 `child_process.spawn` + 信号量控制，JS/TS AST 扫描使用 `Promise.all` 控制异步任务并发，间隔 100ms 启动，单条命令 30 秒超时
- [ ] 大型仓库（>10000 commits）自动添加 `--since` 限制并在报告中标注
- [ ] 创建时间早于追溯范围的死代码标注为"早于追溯范围"
- [ ] Git 命令失败处理正确：跳过该项标注"Git 追溯失败"，不中断 Phase 2
- [ ] Phase 2 输出格式正确：包含 id、author、createdAt、creationCommit、creationMessage、diedAt、deathCommit、deathMessage、lifespanDays、keyModifications、isRenamed、renamedTo、traceStatus 字段
- [ ] traceStatus 取值正确：success/failed/timeout/out_of_range/not_git_repo

## Phase 3 — 墓志铭生成
- [ ] 每条墓志铭包含完整字段：葬身之处、生卒年月、创造者、死因、最后身影、遗产、代码摘要、墓志铭文字
- [ ] 墓志铭文字生成机制正确：模板 + 上下文填充，不依赖 LLM，离线可用，输出确定性
- [ ] 模板系统按 8 个死因类别分组（技术迁移/被替代/主动移除/标记废弃/重构清理/Bug修复后遗留/出生即死亡/原因不明），每组 3-5 个模板，轮询选择避免重复；轮询溢出机制：当死代码数量超过模板数量时循环使用（第 N 条使用第 (N mod 模板数) 个模板）
- [ ] 职责推断逻辑正确：优先级为 代码名语义 > codeSnippet 注释 > 文件路径语义 > 默认值"某段逻辑"
- [ ] 死因推断基于 Phase 2 的 deathMessage 字段关键词匹配；存活天数为0优先判定"出生即死亡"；格式为"{类别}：{摘要（截断至80字符）}"
- [ ] 遗产分析正确：基于 Phase 1 引用关系，区分"删除需联动"/"可随主代码一并删除"/"可安全删除"三种情况
- [ ] 疑似死代码的墓志铭末尾附加"⚠️ 此墓可能为空棺——疑似仍被暗中召唤"标注
- [ ] 疑似死代码在死因字段额外标注 confidenceReason
- [ ] 简化报告（非 Git 仓库）格式正确：保留葬身之处/类型/行数/代码摘要，其他字段标注"未知"，不生成墓志铭文字，仅输出结构化表格
- [ ] 墓地统计摘要完整：总数分 confidence 统计 medium 项再分 confidenceReason 子类、行数、最长寿/最短命（排除0天）、最高产墓碑匠（前3名）、死代码类型分布、优先清理列表（按行数排序最多10条）
- [ ] 清理建议正确分为三类：🟢 可安全删除 / 🟡 建议审查 / 🔴 谨慎处理，每类按行数从大到小排序，每条含 ID/名称/文件路径/行数/confidenceReason

## 报告输出
- [ ] Markdown 格式报告结构完整、排版美观
- [ ] HTML 格式报告包含内联 SVG 可视化统计图表，不依赖外部资源
- [ ] HTML 报告图表正确：死代码类型分布饼图、存活时间分布柱状图、作者贡献热力图
- [ ] 非 Git 仓库时 HTML 报告图表降级正确：存活时间柱状图和作者热力图替换为文字提示，仅保留类型分布饼图
- [ ] 输出路径处理正确：指定 outputPath 写入文件，不指定输出到标准输出
- [ ] 扫描进度反馈正确：通过 stderr 输出三阶段进度，不影响 stdout 报告内容

## 端到端验证
- [ ] 完整流水线在模拟项目上端到端运行成功
- [ ] 非 Git 仓库场景降级处理正确（简化报告格式）
- [ ] 多语言项目扫描结果准确（JS/TS、Python、Go、Rust、通用降级、工具链不可用时降级）
- [ ] 增量扫描模式结果正确
- [ ] 排除项和配置选项（--exclude-exports、--exclude-types、自定义排除路径）生效
- [ ] HTML 报告图表正确渲染（含非 Git 仓库时图表降级）
- [ ] 扫描进度反馈不污染报告输出（stderr/stdout 分离）
- [ ] --since 参数类型检测正确（commit hash / 日期字符串 / 无效值报错）

## 跨包引用追踪（Monorepo 进阶模式）
- [ ] `--cross-package` 参数解析正确，模式切换正常
- [ ] 全局符号导出表构建正确（解析所有子包的 package.json 的 exports/main/module 字段）
- [ ] 跨包 import/require 解析正确（处理路径别名、包名映射）
- [ ] 跨包引用关系判定正确（A 包导出的符号被 B 包使用则不视为死代码）
- [ ] `crossPackageReferences` 字段输出正确（记录跨包引用来源）
- [ ] 跨包引用追踪性能保护正确（>50 子包时警告、增量构建符号表）

## 动态调用模式识别增强
- [ ] 变量值追踪正确（赋值链追踪至字符串常量，最多 5 层）
- [ ] 映射表追踪正确（追踪映射表是否被遍历调用）
- [ ] 回调注册追踪正确（追踪事件是否被触发）
- [ ] 新增 confidenceReason 取值正确（dynamic_call_resolved/dynamic_call_unresolved/event_handler/callback_registered）
- [ ] 数据流分析性能保护正确（>10 万行代码时降级为仅当前文件分析）

## 测试文件死代码特殊处理
- [ ] `--include-tests` 参数解析正确
- [ ] 测试特有死代码类型识别正确（未使用的 mock/fixture/辅助函数/skip 测试用例）
- [ ] 测试文件死代码独立统计正确，报告章节生成正确
- [ ] 测试文件排除规则正确（与 --exclude-paths 合并，排除优先级高于 --include-tests）

## 增量扫描持久化状态
- [ ] `.deadcodecache` 缓存文件格式设计合理，读写逻辑正确
- [ ] 文件内容哈希计算正确（SHA-256），变更检测准确
- [ ] 增量扫描执行逻辑正确（仅扫描变更文件，更新受影响符号的 Git 考古）
- [ ] 缓存失效处理正确（配置不一致/版本不兼容/损坏/ --no-cache）
- [ ] `--clear-cache` 参数和缓存清理逻辑正确
- [ ] 缓存文件权限管理正确（600 权限）

## 并行化扫描器
- [ ] Worker Threads 池管理正确（最大并行数为 CPU 核心数 - 1）
- [ ] 多语言并行扫描正确（每种语言在独立 Worker Thread 中执行）
- [ ] 单语言内文件分批并行扫描正确（每批 100 个文件）
- [ ] 批次间结果合并正确（处理跨文件引用关系）
- [ ] 并行扫描性能指标输出正确（总耗时、时间节省比例、各语言耗时分布）
- [ ] 并行扫描降级正确（Worker Threads 不可用时降级为串行扫描）

## 流式输出
- [ ] `--stream` 参数解析正确，JSON Lines 格式输出正确
- [ ] 流式进度输出正确（progress/result/summary/error 类型）
- [ ] 流式输出与标准输出互斥逻辑正确
- [ ] 流式输出错误处理正确（不中断扫描）

## 交互式 HTML 报告
- [ ] `--interactive` 参数解析正确
- [ ] 过滤控件功能正常（按 confidence/类型/作者/存活天数筛选）
- [ ] 排序控件功能正常（按行数/存活天数/创建时间/死亡时间排序）
- [ ] 搜索框功能正常（按名称/文件路径/commit message 搜索）
- [ ] 条目点击跳转功能正常（生成 vscode://file/{path}:{line} 等 IDE 链接）
- [ ] 虚拟滚动功能正常（>1000 条目时仅渲染可见区域）
- [ ] URL 参数持久化功能正常（交互状态保存到 URL）
- [ ] 筛选结果导出功能正常（CSV/JSON 格式）

## 集成编辑器/IDE 快速修复
- [ ] 删除建议生成正确（单文件删除/函数删除/批量删除脚本）
- [ ] `.deadcode-cleanup.sh` 脚本生成正确（默认注释形式，含警告信息）
- [ ] `--ide-config` 参数和 `.deadcode.json` 配置文件生成正确

## 死代码"复活预警"
- [ ] 复活预警检测逻辑正确（`git log -S --since="3 months ago"` 检查近期新增引用）
- [ ] `revivalWarning` 字段输出正确
- [ ] "⚡ 疑似回归"报告章节生成正确
- [ ] `--revival-period` 参数解析正确（支持 days/weeks/months/years）

## 新增语言支持（Java/C#/Kotlin/Swift）
- [ ] Java 项目检测正确（pom.xml/build.gradle/build.gradle.kts）
- [ ] Java 扫描器降级链正确（javaparser → checkstyle → 通用正则）
- [ ] Java 特殊处理正确（Spring 注解排除、Lombok 注解处理）
- [ ] C# 项目检测正确（*.csproj/*.sln）
- [ ] C# 扫描器降级链正确（dotnet CLI/Roslyn → 通用正则）
- [ ] C# 特殊处理正确（[Obsolete] 标记）
- [ ] Kotlin 项目检测正确（*.kt/*.kts/build.gradle.kts）
- [ ] Kotlin 扫描器降级链正确（detekt → 通用正则）
- [ ] Kotlin 特殊处理正确（companion object、object 声明、扩展函数）
- [ ] Swift 项目检测正确（*.swift/Package.swift/*.xcodeproj）
- [ ] Swift 扫描器降级链正确（swiftlint → 通用正则）
- [ ] Swift 特殊处理正确（@objc/@IBAction/@IBOutlet）
- [ ] 新增语言工具链检测和降级逻辑正确

## 框架特定规则插件化
- [ ] `.deadcode-rules.js` 规则文件加载和校验正确
- [ ] 自定义入口文件列表（entryFiles）生效
- [ ] 自定义排除模式（excludePatterns）生效
- [ ] 自定义疑似模式（suspiciousPatterns）生效
- [ ] 装饰器白名单（decoratorWhitelist）生效
- [ ] `--preset` 参数和内置框架预设规则生效（nextjs/nestjs/angular/vue/react/express/fastapi/django/spring-boot）

## 配置白名单与忽略注释
- [ ] `.deadcodeignore` 文件解析正确（与 .gitignore 格式兼容）
- [ ] 源码忽略注释解析正确（dead-code-ignore-next/dead-code-ignore-start/end）
- [ ] 忽略优先级逻辑正确（注释 > 白名单 > 默认排除）

## 调试模式
- [ ] `--verbose`/`-v` 参数解析正确
- [ ] Phase 1 调试输出正确（判定过程、confidence 依据、引用追踪过程）
- [ ] Phase 2 调试输出正确（Git 命令执行过程和结果）
- [ ] 性能指标输出正确（各阶段耗时、各文件扫描耗时）
- [ ] `--debug-log` 参数和日志文件输出正确（JSON Lines 格式）
- [ ] `--verbose-timestamps` 参数生效

## 版本化输出格式
- [ ] 报告头部 schema 版本号正确（Markdown/HTML/JSON 三种格式）
- [ ] `--output-version` 参数和版本选择逻辑正确
- [ ] 版本兼容性检查正确（major 版本相同视为兼容）
- [ ] `--schema-doc` 参数和 JSON Schema 文档输出正确
