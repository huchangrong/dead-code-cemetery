# Dead Code Cemetery（死代码墓地）Skill Spec

## Why
项目重构和新人接手时，死代码是最大的认知负担之一。现有工具（如 ESLint unused-vars）只能机械地标记"未使用"，无法回答：**这段代码为什么存在？什么时候被遗忘的？能否安全删除？** 本 Skill 将死代码检测与 Git 历史考古结合，以叙事化的"墓志铭"报告呈现，让开发者在删除前真正理解每段死代码的前世今生。

## What Changes
- 新增 Skill：`dead-code-cemetery`，接受项目路径作为输入，输出结构化的墓地报告
- 实现三阶段流水线：死代码扫描 → Git 考古 → 墓志铭生成
- 支持 5 类死代码检测：未使用的函数/方法、未使用的变量/常量、未使用的文件、废弃的配置、死分支
- 输出 Markdown 格式的墓地报告，包含逐条墓志铭 + 统计摘要 + 清理建议
- 区分"绝对死代码"与"疑似死代码"（可能通过反射/动态调用），对疑似项标注 ⚠️

## Impact
- Affected specs: 新增独立 Skill，不影响现有功能
- Affected code: 新增 Skill 目录及脚本，不修改已有代码

---

## ADDED Requirements

### Requirement: Skill 运行时与集成
系统 SHALL 以 Node.js 作为运行时，通过 AI Agent 调用执行。

#### Scenario: 运行时环境
- **WHEN** Skill 被调用
- **THEN** 系统在 Node.js >= 18 环境下执行
- **AND** 依赖管理通过项目根目录的 package.json 实现
- **AND** 外部依赖仅限：TypeScript Compiler API（JS/TS AST 解析）、simple-git（Git 命令封装）、无其他重依赖

#### Scenario: 跨语言 AST 解析策略
- **WHEN** 需要解析非 JS/TS 语言的代码
- **THEN** 采用以下策略：
  - **Python**：通过 Node.js 子进程调用系统 Python（`python3 -c "import ast; ..."`），将 AST 解析结果以 JSON 格式输出到 stdout，Node.js 侧解析 JSON 获取符号信息。若系统无 Python，降级为通用正则扫描器
  - **Go**：通过 Node.js 子进程调用 `go vet` 和 `go list` 命令获取未使用符号信息。若系统无 Go 工具链，降级为通用正则扫描器
  - **Rust**：通过 Node.js 子进程调用 `cargo metadata` 和 rust-analyzer（若可用）获取符号信息。若均不可用，降级为通用正则扫描器
- **AND** 每种语言的扫描器在初始化时检测工具链可用性，不可用时自动降级并记录警告

#### Scenario: AI Agent 集成
- **WHEN** AI Agent 接收到用户的代码清理/重构/技术债盘点请求
- **THEN** Agent 调用本 Skill，传入项目路径和可选参数
- **AND** Skill 执行完成后，将报告内容返回给 Agent
- **AND** Agent 可基于报告内容向用户提供建议或执行后续操作

#### Scenario: 触发条件
- **WHEN** 用户表达以下意图之一
- **THEN** Agent 应考虑调用本 Skill：
  - "帮我清理死代码" / "找出没用的代码"
  - "项目有哪些技术债" / "盘点无用代码"
  - "重构前先看看哪些代码可以删"
  - "这个项目有多少废弃的代码"

### Requirement: Dead Code Scanner（Phase 1）
系统 SHALL 提供静态分析能力，扫描项目中的死代码，输出结构化的死代码清单。

#### Scenario: 检测未使用的函数
- **WHEN** 用户指定项目路径并启动扫描
- **THEN** 系统遍历项目源码，识别定义了但未被任何位置调用的函数/方法
- **AND** 对每条结果输出：id、type、name、file、startLine、endLine、lineCount、confidence（high/medium）、confidenceReason、codeSnippet（前 3 行代码摘要）

#### Scenario: 检测未使用的变量/常量
- **WHEN** 扫描发现赋值了但从未被读取的变量或常量
- **THEN** 将其标记为死代码，type 为 `unused_variable`
- **AND** 输出包含 startLine、endLine、lineCount、confidenceReason、codeSnippet 字段

#### Scenario: 检测未使用的文件
- **WHEN** 扫描发现存在但没有被任何模块 import/require 的文件
- **THEN** 将其标记为死代码，type 为 `unused_file`
- **AND** 排除入口文件和配置文件
- **AND** 入口文件识别规则：1) 读取项目配置（package.json 的 main/bin 字段、pyproject.toml 的 entry_points）确定入口；2) 无配置时使用约定规则（index.ts、main.ts、index.py、main.go、cmd/ 目录下的文件）

#### Scenario: 检测废弃的配置
- **WHEN** 扫描发现已被注释或不再生效的配置项
- **THEN** 将其标记为死代码，type 为 `deprecated_config`
- **AND** 检测范围包括：被注释掉的 JSON/YAML/TOML 配置项、被条件编译排除的代码块（如 `#ifdef DISABLED`）、标记为 deprecated 但仍存在的配置

#### Scenario: 检测死分支
- **WHEN** 扫描发现条件永远为 false 的分支
- **THEN** 将其标记为死代码，type 为 `dead_branch`
- **AND** 检测模式按语言适配：
  - **JavaScript/TypeScript**：`if (false)`、`if (0)`、`if (null)`、`if (undefined)`、`if ("")`、常量比较恒假（如 `if (ENV === 'never_exists')`）
  - **Python**：`if False:`、`if 0:`、`if None:`、`if "":`、常量比较恒假
  - **Go**：`if false {`、`if 0 {`、`if nil {`、常量比较恒假
  - **Rust**：`if false {`、`if 0 {`、常量比较恒假（Rust 无 null，但有 `Option::None`）
- **AND** 对于条件编译指令（如 `#ifdef DISABLED`、`#if 0`），同样标记为死分支

#### Scenario: 疑似死代码标注
- **WHEN** 检测到的"未使用"代码可能通过反射、动态 import、eval 等方式被调用
- **THEN** 将其 confidence 标记为 `medium`，confidenceReason 标记为具体原因，并附加 ⚠️ 警告标识
- **AND** 在报告中与 confidence 为 `high` 的绝对死代码区分展示
- **AND** 疑似判断规则：1) 函数名出现在字符串字面量中（可能被 `eval` 或 `new Function` 调用）→ confidenceReason="dynamic_call"；2) 存在动态 import 模式（如 `import(variable)`）→ confidenceReason="dynamic_import"；3) 函数被注册到全局对象或映射表中（如 `routes['/api'] = handler`）→ confidenceReason="global_registration"

#### Scenario: 排除项
- **WHEN** 扫描遇到以下情况
- **THEN** 默认排除：
  - **测试文件中的辅助函数**（仅被同文件测试调用的不算死代码）。测试文件定义：文件名匹配 `*.test.ts`、`*.spec.ts`、`*_test.py`、`*_test.go` 等命名约定，或位于 `__tests__/`、`tests/`、`test/` 目录下。辅助函数定义：在测试文件内定义、仅被同文件的 `describe`/`it`/`test` 块或 `setup`/`teardown` 钩子调用的函数
  - **装饰器/注解标记的类**（可能被框架通过反射实例化，如 Python 的 `@dataclass`、`@Entity`，Java/Spring 的 `@Service`、`@Component` 等）
- **AND** **不默认排除，但标记为疑似**：
  - **装饰器注册的函数**（如 Python 的 `@app.route`、`@pytest.fixture`，Go 的 `http.HandleFunc` 等）→ 标记为 confidence=medium，confidenceReason="decorator_registration"
  - **导出项（export）**——导出但从未被任何外部或内部模块 import 的函数/变量 → 标记为 confidence=medium，confidenceReason="exported_unused"
  - **类型定义（interface/type）**——未使用的类型定义也标记为死代码
- **AND** 提供 `--exclude-exports` 选项，启用后排除所有导出项（适用于库项目，导出项可能被外部消费者使用）
- **AND** 提供 `--exclude-types` 选项，启用后排除未使用的类型定义

#### Scenario: 引用关系收集
- **WHEN** Phase 1 扫描完成
- **THEN** 对每条死代码，记录其引用者和被引用者（即哪些死代码调用了它，它又调用了哪些死代码）
- **AND** 该引用关系数据供 Phase 3 的"遗产分析"使用

#### Scenario: 统一输出格式
- **WHEN** Phase 1 扫描完成
- **THEN** 每条死代码的输出格式为（以 unused_function 为例）：
```json
{
  "id": "DC-001",
  "type": "unused_function",
  "name": "legacyAuth",
  "file": "src/auth/legacy.ts",
  "startLine": 42,
  "endLine": 58,
  "lineCount": 17,
  "confidence": "high",
  "confidenceReason": null,
  "codeSnippet": "function legacyAuth(token: string) {\n  // OAuth1.0 legacy\n  ...",
  "referencedBy": ["DC-003"],
  "references": ["DC-005"]
}
```
- **AND** 不同 type 的字段映射规则：
  - `unused_function` / `unused_variable`：name 为函数/变量名，startLine/endLine 为定义范围，lineCount 为行数
  - `unused_file`：name 为文件名（含相对路径），startLine=1，endLine 为文件总行数，lineCount 为文件总行数
  - `deprecated_config`：name 为配置项键名（如 `"OLD_API_ENDPOINT"`），startLine/endLine 为该配置项所在行范围，lineCount 为占用的行数
  - `dead_branch`：name 为条件表达式文本（截断至 50 字符，如 `"ENV === 'never_exists'"`），startLine/endLine 为分支体范围，lineCount 为分支体行数

#### Scenario: 解析错误处理
- **WHEN** 扫描过程中遇到无法解析的文件（语法错误、编码问题等）
- **THEN** 跳过该文件，记录到警告日志
- **AND** 在报告末尾列出所有跳过的文件及原因
- **AND** 不因单个文件的解析错误中断整个扫描

#### Scenario: 二进制文件处理
- **WHEN** 扫描过程中遇到二进制文件（如 `.wasm`、`.so`、`.dll`、`.exe` 等）
- **THEN** 跳过该文件，记录到警告日志
- **AND** 二进制文件识别规则：文件扩展名在排除列表中，或文件内容包含 NULL 字节（`\x00`）

#### Scenario: 超大文件处理
- **WHEN** 扫描过程中遇到超大文件（如打包后的 bundle.js > 10MB）
- **THEN** 系统设置单文件扫描超时（默认 60 秒），超时后跳过该文件并记录警告
- **AND** 对超大文件不进行完整 AST 解析，降级为正则模式扫描（精度较低）

#### Scenario: 项目路径异常处理
- **WHEN** 项目路径不存在或无访问权限
- **THEN** 输出明确错误提示："项目路径不存在：{path}" 或 "无权限访问项目路径：{path}"
- **AND** 以非零退出码终止执行，不生成报告

#### Scenario: 空项目处理
- **WHEN** 项目路径下没有源代码文件（仅有配置文件或目录为空）
- **THEN** 输出提示"项目中未发现可扫描的源代码文件"，不生成报告

#### Scenario: 无死代码处理
- **WHEN** 扫描完成但未发现任何死代码
- **THEN** 输出祝贺信息"🎉 项目中未发现死代码，代码库非常健康！"

### Requirement: Git Archaeologist（Phase 2）
系统 SHALL 对每条死代码执行 Git 历史追溯，提取其"一生"的关键信息。

#### Scenario: 追溯函数级别历史
- **WHEN** Phase 1 输出一条 type 为 `unused_function` 的死代码
- **THEN** 系统通过 `git log -S "functionName" --source --all` 追踪该函数在历史中的出现和消失
- **AND** 提取：原始作者、创建时间、创建原因（commit message）、关键修改记录、死亡时间、存活天数
- **AND** 对函数重命名场景的处理：若 `git log -S` 显示函数名在某次 commit 中消失但同 commit 中出现了新函数名，标记为"重命名迁移"而非"死亡"，confidence 降为 medium

#### Scenario: 追溯文件级别历史
- **WHEN** Phase 1 输出一条 type 为 `unused_file` 的死代码
- **THEN** 系统通过 `git log --follow <filepath>` 追踪文件级别的迁移史
- **AND** 提取与函数级别相同维度的信息

#### Scenario: 追溯变量/常量历史
- **WHEN** Phase 1 输出一条 type 为 `unused_variable` 的死代码
- **THEN** 系统通过 `git log -S "variableName" --source --all` 追踪变量的出现和消失
- **AND** 提取同维度信息
- **AND** 对变量名过短（≤2 字符）的情况，追加文件路径限定（`-- <filepath>`）以减少误匹配

#### Scenario: 追溯废弃配置历史
- **WHEN** Phase 1 输出一条 type 为 `deprecated_config` 的死代码
- **THEN** 系统通过 `git log -S "configKey" -- <configFilePath>` 追踪配置项的变化
- **AND** 提取同维度信息

#### Scenario: 追溯死分支历史
- **WHEN** Phase 1 输出一条 type 为 `dead_branch` 的死代码
- **THEN** 系统通过 `git log -L :<functionName>:<filepath>` 或 `git log -S "conditionExpression" -- <filepath>` 追踪分支条件的变化
- **AND** 提取同维度信息

#### Scenario: 关键修改记录筛选
- **WHEN** 提取历史修改记录
- **THEN** "关键修改"定义为满足以下任一条件的 commit：
  - commit message 包含 refactor / rewrite / migrate / replace / deprecate / remove / fix 等关键词
  - 修改行数超过该死代码总行数的 30%
  - 作者发生变更（不同于原始作者）
- **AND** 最多保留 5 条关键修改记录，按时间倒序排列

#### Scenario: 死亡时间判定
- **WHEN** 通过 `git log -S` 追踪函数/变量的历史
- **THEN** "死亡时间"的判定逻辑：
  - 通过 `git log -S "symbolName" --diff-filter=D` 找到该符号从代码中消失的 commit（即删除行包含该符号名的 commit），该 commit 即为死亡时间
  - 若 `git log -S` 显示该符号从未消失（仍存在于当前代码中），则说明 Phase 1 判定有误，将该条目从死代码列表中移除并记录警告
  - 若该符号从未被任何代码引用过（创建后即为死代码），则死亡时间等于创建时间，存活天数标记为 0，死因标注为"出生即死亡"
- **AND** 注意：`git log -S` 追踪的是字符串在 diff 中的出现/消失，不等同于"被引用/不被引用"。对于名称过于通用的符号（如 `get`、`set`、`data`），`-S` 可能产生误匹配，此时应结合文件路径限定（`-- <filepath>`）提高精度

#### Scenario: "墓碑匠"归属逻辑
- **WHEN** 需要统计每个作者创建的死代码数量
- **THEN** 归属判定规则：
  - 首选：通过 `git log --format="%H %an" -S "symbolName" -- <filepath>` 找到该符号首次出现的 commit（即 `git log -S` 结果中最早的一条），该 commit 的作者即为"创造者"
  - 降级：若 `git log -S` 结果为空（符号名在 diff 中不可追踪），则使用 `git blame <filepath> -L <startLine>,<endLine>` 中出现次数最多的作者
- **AND** 注意：不使用 `--diff-filter=A`，因为它筛选的是新增文件而非新增行

#### Scenario: 并发策略
- **WHEN** Phase 2 需要对多条死代码执行 Git 命令
- **THEN** 系统以最多 5 个并发任务执行 Git 命令
- **AND** 并发模型说明：
  - **Git 命令执行**：使用 Node.js `child_process.spawn` 启动子进程，通过 `Promise.all` 配合信号量控制并发数为 5
  - **JS/TS AST 扫描**：在 Node.js 主线程内执行，不涉及子进程；若需并发处理多文件，使用 `Promise.all` 控制异步任务并发
  - **Python/Go/Rust 扫描**：通过 `child_process.spawn` 调用外部工具链，同样使用信号量控制并发
- **AND** 每个并发任务之间间隔 100ms 启动，避免对 Git 仓库造成过大压力
- **AND** 单条 Git 命令设置 30 秒超时，超时后跳过该项并记录警告

#### Scenario: 非 Git 仓库降级处理
- **WHEN** 项目路径不是 Git 仓库或 Git 不可用
- **THEN** 系统跳过 Phase 2，在报告中标注"Git 历史不可用，墓志铭信息不完整"
- **AND** 仍然输出 Phase 1 的扫描结果和 Phase 3 的简化报告
- **AND** 简化报告格式：保留葬身之处、类型、行数、代码摘要信息，生卒年月/创造者/死因/最后身影字段标注为"未知"，不生成墓志铭文字，仅输出结构化表格
- **AND** 若用户同时指定了 `--since` 参数，输出错误提示"增量扫描模式需要 Git 仓库，当前项目不是 Git 仓库"，并以全量模式执行 Phase 1

#### Scenario: 大型仓库性能保护
- **WHEN** 项目 Git 历史超过 10,000 次提交
- **THEN** 系统对 `git log` 命令添加 `--since` 限制，仅追溯最近 2 年的历史
- **AND** 在报告中标注"历史追溯范围受限（仅最近 2 年）"
- **AND** 若死代码的创建时间早于 2 年前，其创建信息标注为"早于追溯范围"

#### Scenario: Git 命令失败处理
- **WHEN** 单条 Git 命令执行失败（返回非零退出码）
- **THEN** 跳过该条死代码的考古信息，在报告中标注"Git 追溯失败"
- **AND** 不因单条命令失败中断整个 Phase 2

#### Scenario: Phase 2 统一输出格式
- **WHEN** Phase 2 对单条死代码的考古完成
- **THEN** 输出格式为：
```json
{
  "id": "DC-001",
  "author": "zhangsan",
  "createdAt": "2023-03-15",
  "creationCommit": "a3f2b1c",
  "creationMessage": "feat: add legacy auth support",
  "diedAt": "2024-01-20",
  "deathCommit": "c9a1f3d",
  "deathMessage": "feat: migrate to OAuth2.0",
  "lifespanDays": 311,
  "keyModifications": [
    { "commit": "b7d4e2a", "date": "2023-06-10", "author": "lisi", "message": "refactor: extract auth utils", "linesChanged": 12 }
  ],
  "isRenamed": false,
  "renamedTo": null,
  "traceStatus": "success"
}
```
- **AND** traceStatus 取值：`success`（追溯成功）、`failed`（Git 命令失败）、`timeout`（超时）、`out_of_range`（早于追溯范围）、`not_git_repo`（非 Git 仓库）

### Requirement: Epitaph Generator（Phase 3）
系统 SHALL 为每条死代码生成叙事化的墓志铭报告。

#### Scenario: 生成单条墓志铭
- **WHEN** Phase 1 和 Phase 2 的数据就绪
- **THEN** 为每条死代码生成包含以下信息的墓志铭：
  - 葬身之处（文件路径:startLine-endLine）
  - 生卒年月（创建日期 — 死亡日期，及存活天数）
  - 创造者（Git 作者）
  - 死因（基于 commit message 推断的废弃原因）
  - 最后的身影（导致其被遗弃的 commit hash + message）
  - 遗产（遗留影响：是否仍被其他死代码引用，列出引用者 ID 和名称）
  - 代码摘要（前 3 行代码，供读者快速回忆代码内容）
  - 墓志铭（1-3 句克制的诗意文字，基于上下文生成）

#### Scenario: 墓志铭文字生成机制
- **WHEN** 需要生成墓志铭文字
- **THEN** 采用**模板 + 上下文填充**机制（不依赖 LLM 调用，确保离线可用和输出确定性）：
  - 模板库按死因类别分组，每组 3-5 个模板
  - 模板中的占位符从 Phase 1/2 数据填充：`{name}`（代码名）、`{purpose}`（从代码摘要和命名推断的职责）、`{deathReason}`（死因类别）、`{lifespan}`（存活天数）
  - 同一死因类别的模板按轮询方式选择，避免重复
  - **轮询溢出机制**：当同一类别的死代码数量超过模板数量时，循环使用模板（即第 N 条死代码使用第 (N mod 模板数) 个模板），确保输出多样性
- **AND** 模板库覆盖所有 8 个死因类别（含出生即死亡）：
  - 技术迁移："我曾以 {purpose} 为名，在 {lifespan} 天里守护着每一次调用。直到 {deathReason} 的浪潮将我淹没。" / "{purpose}——{lifespan} 天的坚守，终结于一次不可逆的迁移。旧世界关上了门，新世界没有我的位置。" / "技术更迭从不等人。{lifespan} 天后，{purpose} 成了旧时代的遗物。"
  - 被替代："{purpose}——这个承诺我曾信守了 {lifespan} 天，直到更好的选择出现。不是被删除的，只是被遗忘了。" / "在 {lifespan} 天里，我是唯一的答案。后来者接过了我的职责，而我成了注释里的一个名字。" / "有人写下了更好的实现。{lifespan} 天后，{purpose} 默默退场。"
  - 主动移除："曾经需要 {purpose} 的 {lifespan} 天，最终化为一次果断的删除。存在过，就够了。" / "{lifespan} 天的代码，在一句 remove 中画上句号。没有遗憾，只是不再需要。" / "{purpose}——{lifespan} 天后，有人决定让它成为历史。删除是另一种形式的告别。"
  - 标记废弃："在 {lifespan} 天的服役后，我被标记为过时。代码还在，但没有人再需要我。" / "{purpose}——{lifespan} 天后被盖上 deprecated 的印章。活着，却已经死了。" / "deprecated 是一个温柔的判决。{lifespan} 天后，{purpose} 等待着那个永远不会来的删除。"
  - 重构清理："重构的风吹过，{purpose} 在 {lifespan} 天后失去了位置。不是做错了什么，只是不再属于这里。" / "{lifespan} 天的代码，在重构中被重新定义。旧的我被拆散，新的我不再叫这个名字。" / "代码结构变了，{purpose} 在 {lifespan} 天后成了多余的拼图。重构不关心过去，只面向未来。"
  - Bug修复后遗留："一个 Bug 的修复，让 {purpose} 在 {lifespan} 天后成了多余的补丁。问题不在了，我也不在了。" / "为了修复而生，在 {lifespan} 天后随 Bug 的消失而消散。我是代码里的绷带，伤口愈合后就被揭下。" / "Bug 走了，{purpose} 却留下了。{lifespan} 天后，这段临时代码终于等到了清理。"
  - 出生即死亡："从未被需要，从未被调用。{lifespan} 天的存在，是一场沉默的等待。" / "写下的那一刻就注定被遗忘。{lifespan} 天的沉默，是唯一的故事。" / "有人写了 {purpose}，却从未有人使用。{lifespan} 天的等待，以删除告终。"
  - 原因不明："不知何时起，再没有人调用我的名字。{lifespan} 天的沉默，是唯一的墓志铭。" / "{purpose}——{lifespan} 天里，我等待一个永远不会来的调用。没有人记得为什么不需要我了。" / "时间悄悄带走了 {purpose} 的意义。{lifespan} 天后，它成了代码库里的幽灵。"

#### Scenario: 职责推断逻辑
- **WHEN** 需要填充模板中的 `{purpose}` 占位符
- **THEN** 推断规则（按优先级）：
  1. 代码名包含明确语义（如 `legacyAuth` → "认证"、`validateEmail` → "邮箱验证"）：提取核心动词+名词组合
  2. 代码摘要（codeSnippet）中的注释（如 `// OAuth1.0 legacy` → "OAuth1.0 认证"）
  3. 文件路径语义（如 `src/auth/legacy.ts` → "认证模块"）
  4. 无法推断时使用默认值："某段逻辑"

#### Scenario: 死因推断逻辑
- **WHEN** 需要推断死因
- **THEN** 基于导致代码"死亡"的 commit message（即 Phase 2 的 deathMessage 字段）进行关键词匹配：
  - 包含 migrate / migration → "技术迁移"
  - 包含 replace / substitute → "被替代"
  - 包含 remove / delete → "主动移除"
  - 包含 deprecate / deprecated → "标记废弃"
  - 包含 refactor / rewrite → "重构清理"
  - 包含 fix / bugfix → "Bug 修复后遗留"
  - 存活天数为 0 → "出生即死亡"（此条优先于关键词匹配）
  - 无法匹配 → "原因不明，悄然消逝"
- **AND** 死因描述格式为："{推断类别}：{commit message 摘要（取第一行，截断至 80 字符）}"

#### Scenario: 遗产分析
- **WHEN** 生成墓志铭的"遗产"字段
- **THEN** 基于 Phase 1 收集的引用关系数据：
  - 若该死代码被其他死代码引用 → 列出引用者 ID 和名称，标注"删除需联动"
  - 若该死代码引用了其他死代码 → 列出被引用者 ID 和名称，标注"可随主代码一并删除"
  - 若无引用关系 → 标注"无（可安全删除）"

#### Scenario: 疑似死代码的墓志铭特殊标注
- **WHEN** 死代码的 confidence 为 medium
- **THEN** 墓志铭末尾附加"⚠️ 此墓可能为空棺——疑似仍被暗中召唤"
- **AND** 在清理建议中归入 🔴 谨慎处理类别
- **AND** 在墓志铭的"死因"字段中额外标注 confidenceReason（如"可能被动态调用"、"导出但未被使用"）

#### Scenario: 生成墓地统计摘要
- **WHEN** 所有墓志铭生成完毕
- **THEN** 输出统计摘要，包含：
  - 死代码总数（分 confidence 统计：high / medium，medium 项再分 confidenceReason 子类）
  - 累计死代码行数
  - 最长寿的死代码（存活天数最长，含名称和天数）
  - 最短命的死代码（存活天数最短，排除存活 0 天的"出生即死亡"项，含名称和天数）
  - 最高产的"墓碑匠"（按作者统计创建的死代码数量，取前 3 名）
  - 死代码类型分布（unused_function / unused_variable / unused_file / deprecated_config / dead_branch 各多少）
  - 建议优先清理列表（无依赖、confidence=high 的项，按行数从大到小排序，最多列出 10 条）

#### Scenario: 生成清理建议
- **WHEN** 报告生成完毕
- **THEN** 将死代码分为三类：
  - 🟢 可安全删除（无任何引用，confidence=high）
  - 🟡 建议审查（被其他死代码引用，删除需联动）
  - 🔴 谨慎处理（confidence=medium，可能被动态调用）
- **AND** 每类按行数从大到小排序
- **AND** 每条建议包含：ID、名称、文件路径、行数、confidenceReason（简要原因）

### Requirement: Skill 接口与配置
系统 SHALL 提供清晰的 Skill 调用接口和可配置项。

#### Scenario: 基本调用
- **WHEN** 用户调用 `dead-code-cemetery` Skill 并提供项目路径
- **THEN** 系统执行完整的三阶段流水线并输出报告

#### Scenario: 输入参数
- **WHEN** 用户调用 Skill
- **THEN** 接受以下参数：
  - `projectPath`（必填）：项目根目录的绝对路径
  - `language`（可选）：指定编程语言，不填则自动检测
  - `excludePaths`（可选）：额外排除的路径列表，追加到默认排除列表之后
  - `outputFormat`（可选）：`markdown`（默认）或 `html`
  - `outputPath`（可选）：报告输出文件路径，不填则输出到标准输出
  - `since`（可选）：增量扫描的起始时间点（commit hash 或日期字符串）
  - `excludeExports`（可选，默认 false）：启用后排除所有导出项（适用于库项目）
  - `excludeTypes`（可选，默认 false）：启用后排除未使用的类型定义
  - `perPackage`（可选，默认 false）：启用后对 Monorepo 的每个子包输出独立报告

#### Scenario: `--since` 参数类型检测
- **WHEN** 用户传入 `--since` 参数
- **THEN** 系统按以下规则判断类型：
  - 若匹配 `^[0-9a-f]{7,40}$`（7-40 位十六进制），视为 commit hash
  - 否则视为日期字符串，尝试用 `new Date(since)` 解析；解析失败则报错"无效的 --since 参数：既不是有效的 commit hash，也不是有效的日期字符串"
- **AND** 若项目不是 Git 仓库，输出错误提示"增量扫描模式需要 Git 仓库"，并以全量模式执行 Phase 1

#### Scenario: 配置语言/框架
- **WHEN** 用户指定项目使用的编程语言
- **THEN** 系统使用对应语言的解析策略进行扫描
- **AND** 支持自动检测：通过项目文件（package.json → JS/TS、requirements.txt/pyproject.toml → Python、go.mod → Go、Cargo.toml → Rust）推断语言
- **AND** 多语言项目（如同时存在 package.json 和 requirements.txt）时，对每种语言分别使用对应扫描器

#### Scenario: 配置排除路径
- **WHEN** 用户指定排除路径
- **THEN** 系统在扫描时跳过这些路径
- **AND** 默认排除：`node_modules`、`vendor`、`dist`、`build`、`.git`、`__pycache__`、`.venv`、`target`、`bin`

#### Scenario: 输出格式选择
- **WHEN** 用户指定输出格式
- **THEN** 支持 Markdown（默认）和 HTML 两种格式
- **AND** HTML 格式包含可视化统计图表（使用内联 SVG，不依赖外部资源）

#### Scenario: HTML 报告图表
- **WHEN** 输出格式为 HTML
- **THEN** 包含以下图表：
  - 死代码类型分布饼图（unused_function / unused_variable / unused_file / deprecated_config / dead_branch）
  - 死代码存活时间分布柱状图（按存活天数区间：0-30天 / 31-90天 / 91-365天 / >365天）
  - 作者贡献热力图（按作者 × 死代码类型的矩阵）
- **AND** 非 Git 仓库时：存活时间分布柱状图和作者贡献热力图替换为文字提示"Git 历史不可用，此图表无法生成"，仅保留类型分布饼图（该图仅依赖 Phase 1 数据）

#### Scenario: 增量扫描
- **WHEN** 用户指定 `--since` 参数
- **THEN** 系统执行增量扫描：
  - 若 `since` 为 commit hash：仅扫描该 commit 之后修改过的文件（通过 `git diff --name-only <since>..HEAD` 获取文件列表）
  - 若 `since` 为日期字符串：仅扫描该日期之后修改过的文件（通过 `git diff --name-only --since=<date>` 获取文件列表）
  - 对筛选出的文件执行完整的 Phase 1-3 流程
- **AND** 在报告中标注"增量扫描模式，范围：{since} 至今"

#### Scenario: 扫描进度反馈
- **WHEN** 扫描过程中
- **THEN** 系统通过标准错误输出（stderr）输出进度信息：
  - Phase 1："[1/3] 扫描死代码... 已扫描 {n}/{total} 个文件"
  - Phase 2："[2/3] Git 考古... 已追溯 {n}/{total} 条死代码"
  - Phase 3："[3/3] 生成墓志铭... 已生成 {n}/{total} 条"
- **AND** 进度信息不影响标准输出（stdout）的报告内容

### Requirement: 增量扫描持久化状态
系统 SHALL 支持缓存扫描结果，实现真正的增量扫描，避免每次重新扫描所有文件。

#### Scenario: 缓存文件生成与读取
- **WHEN** 扫描完成
- **THEN** 系统将扫描结果缓存到项目根目录的 `.deadcodecache` 文件
- **AND** 缓存文件格式为 JSON，包含：
  - `version`：缓存格式版本号（当前为 "1.0"）
  - `timestamp`：扫描完成时间戳
  - `scanConfig`：扫描配置快照（language、excludePaths、excludeExports、excludeTypes 等）
  - `files`：已扫描文件列表及其内容哈希（SHA-256）
  - `results`：Phase 1 扫描结果
  - `gitHistory`：Phase 2 Git 考古结果（仅在 Git 仓库中生成）
- **AND** 缓存文件权限设置为 600（仅当前用户可读写）

#### Scenario: 增量扫描执行
- **WHEN** 用户指定 `--since` 参数且存在 `.deadcodecache` 文件
- **THEN** 系统执行增量扫描：
  1. 读取缓存文件，验证 `scanConfig` 与当前配置一致
  2. 通过 `git diff --name-only <since>..HEAD` 获取变更文件列表
  3. 仅对变更文件执行 Phase 1 扫描，更新缓存中的 `results`
  4. 对受影响的符号（变更文件中定义或引用的符号）重新执行 Phase 2 Git 考古
  5. 重新生成 Phase 3 报告
- **AND** 增量扫描完成后更新缓存文件
- **AND** 在报告中标注"增量扫描模式，仅分析 {n} 个变更文件（共 {total} 个文件）"

#### Scenario: 缓存失效处理
- **WHEN** 以下情况发生
- **THEN** 缓存失效，执行全量扫描：
  - 缓存文件不存在
  - 缓存文件 `scanConfig` 与当前配置不一致
  - 缓存文件 `version` 与当前版本不兼容
  - 缓存文件损坏（JSON 解析失败）
  - 用户指定 `--no-cache` 参数强制全量扫描
- **AND** 缓存失效时输出提示"缓存失效，执行全量扫描：{原因}"

#### Scenario: 缓存清理
- **WHEN** 用户指定 `--clear-cache` 参数
- **THEN** 系统删除 `.deadcodecache` 文件并输出提示"缓存已清理"
- **AND** 不执行扫描操作

### Requirement: 并行化扫描器
系统 SHALL 支持多语言项目的并行扫描，缩短总耗时。

#### Scenario: 多语言并行扫描
- **WHEN** 项目包含多种语言（如同时存在 package.json 和 requirements.txt）
- **THEN** 系统使用 Worker Threads 并行调用不同语言的扫描器
- **AND** 并行策略：
  - 每种语言的扫描器在独立的 Worker Thread 中执行
  - 主线程负责协调和合并结果
  - 最大并行数为 CPU 核心数 - 1（至少为 1）
- **AND** 并行扫描结果与串行扫描结果一致（结果不依赖执行顺序）

#### Scenario: 单语言内并行扫描
- **WHEN** 单语言项目包含大量文件（> 1000 个）
- **THEN** 系统将文件列表分批，在多个 Worker Thread 中并行扫描
- **AND** 分批策略：每批 100 个文件，最后一批处理剩余文件
- **AND** 批次间结果合并时处理跨文件引用关系

#### Scenario: 并行扫描性能指标
- **WHEN** 扫描完成
- **THEN** 在报告末尾输出性能指标：
  - 总扫描时间（毫秒）
  - 并行扫描时间节省比例（与串行预估时间对比）
  - 各语言扫描器耗时分布

#### Scenario: 并行扫描降级
- **WHEN** Worker Threads 不可用（如 Node.js 版本过低或环境限制）
- **THEN** 自动降级为串行扫描
- **AND** 输出提示"Worker Threads 不可用，降级为串行扫描"

### Requirement: 流式输出
系统 SHALL 支持流式输出模式，适合集成到 CI/CD 流水线和处理超大报告。

#### Scenario: 流式输出模式
- **WHEN** 用户指定 `--stream` 参数
- **THEN** 系统以 JSON Lines 格式逐条输出结果到指定文件
- **AND** 输出文件路径为 `{outputPath}.jsonl`（若未指定 outputPath，则输出到 `deadcode-results.jsonl`）
- **AND** 每行格式为：
```json
{"type": "progress", "phase": 1, "current": 100, "total": 500, "message": "扫描死代码..."}
{"type": "result", "data": { ... Phase 1 结果 ... }}
{"type": "result", "data": { ... Phase 2 结果 ... }}
{"type": "result", "data": { ... Phase 3 结果 ... }}
{"type": "summary", "data": { ... 统计摘要 ... }}
```
- **AND** 流式输出与标准输出互斥：指定 `--stream` 时不输出到 stdout

#### Scenario: 流式输出进度
- **WHEN** 流式输出模式启用
- **THEN** 系统实时输出进度信息到 JSONL 文件
- **AND** 进度信息格式为 `{"type": "progress", "phase": N, "current": n, "total": total, "message": "..."}`
- **AND** CI/CD 流水线可实时读取 JSONL 文件监控扫描进度

#### Scenario: 流式输出错误处理
- **WHEN** 流式输出过程中发生错误
- **THEN** 输出错误信息到 JSONL 文件：`{"type": "error", "message": "...", "file": "...", "phase": N}`
- **AND** 不中断扫描，继续处理后续文件

### Requirement: 多语言支持
系统 SHALL 支持主流编程语言的死代码检测。

#### Scenario: JavaScript/TypeScript 项目
- **WHEN** 扫描 JS/TS 项目
- **THEN** 使用 AST 解析（基于 TypeScript Compiler API 或类似工具）识别未使用的导出、函数、变量
- **AND** 正确处理 ES Module（import/export）和 CommonJS（require/module.exports）两种模块系统
- **AND** 正确处理 re-export 模式（`export { foo } from './bar'`），re-export 的符号不算当前文件的引用
- **AND** **TypeScript 类型声明文件（`.d.ts`）处理**：纳入扫描范围，未使用的类型声明标记为 `unused_variable`（type 类型），confidence=high；若类型声明被导出但未被任何模块引用，标记 confidence=medium，confidenceReason="exported_unused"

#### Scenario: Python 项目
- **WHEN** 扫描 Python 项目
- **THEN** 通过 Node.js 子进程调用系统 Python 的 `ast` 模块进行 AST 解析，识别未使用的函数、类、变量
- **AND** 正确处理 `__init__.py` 的导出机制（`__all__` 列表中的符号视为被引用）
- **AND** 正确处理装饰器模式（`@app.route`、`@pytest.fixture` 等注册的函数标记为 confidence=medium，confidenceReason="decorator_registration"）
- **AND** 若系统无 Python，降级为通用正则扫描器并记录警告

#### Scenario: Go 项目
- **WHEN** 扫描 Go 项目
- **THEN** 通过 Node.js 子进程调用 `go vet` 和 `go list` 获取未使用符号信息
- **AND** 正确处理 Go 的包级导出规则（大写开头即导出）
- **AND** 对导出但未被同模块内任何包引用的符号标记为 confidence=medium（confidenceReason="exported_unused"）
- **AND** 若系统无 Go 工具链，降级为通用正则扫描器并记录警告

#### Scenario: Rust 项目
- **WHEN** 扫描 Rust 项目
- **THEN** 通过 Node.js 子进程调用 `cargo metadata` 和 rust-analyzer 获取符号信息
- **AND** 正确处理 `pub` 可见性（pub 但未被 crate 内引用的标记为 confidence=medium，confidenceReason="exported_unused"）
- **AND** 正确处理 `#[cfg(test)]` 标注的测试代码（排除在检测范围外）
- **AND** 尊重 `#[allow(dead_code)]` 标注（跳过已标注的项）
- **AND** 若系统无 Rust 工具链，降级为通用正则扫描器并记录警告

#### Scenario: 不支持的语言降级
- **WHEN** 项目使用不支持的语言
- **THEN** 系统使用基于正则的通用扫描模式（精度较低）
- **AND** 通用扫描规则：1) 函数定义模式匹配（如 `function\s+\w+`、`def\s+\w+`、`func\s+\w+`）；2) 与调用模式交叉比对；3) 文件级 import 分析
- **AND** 在报告中标注"当前语言不支持 AST 级别分析，结果置信度较低"

#### Scenario: Monorepo 结构支持
- **WHEN** 项目使用 monorepo 结构（如 `packages/*`、`apps/*`、pnpm workspace、lerna 管理）
- **THEN** 系统按以下策略处理：
  - **识别规则**：检测项目根目录是否存在 `pnpm-workspace.yaml`、`lerna.json`，或 `package.json` 中存在 `workspaces` 字段
  - **扫描策略**：默认模式下对每个子包（workspace）独立执行扫描，子包之间相互隔离（即 A 包导出的函数被 B 包使用，A 包中该函数不算死代码）
  - **入口文件识别**：每个子包独立识别入口文件（读取子包的 `package.json` 的 `main`/`bin` 字段）
  - **报告输出**：默认输出聚合报告（包含所有子包的死代码），提供 `--per-package` 选项输出每个子包的独立报告
- **AND** 对于 Git 子模块（`git submodule`），将其视为独立仓库处理

### Requirement: 跨包引用追踪（Monorepo 进阶模式）
系统 SHALL 支持在 Monorepo 中跨包分析引用关系，减少因子包隔离导致的误报。

#### Scenario: 跨包引用追踪模式
- **WHEN** 用户指定 `--cross-package` 参数
- **THEN** 系统进入跨包引用追踪模式，分析所有子包之间的引用关系
- **AND** 实现逻辑：
  1. 解析所有子包的 `package.json` 导出映射（`exports`、`main`、`module` 字段），构建全局符号导出表
  2. 扫描所有子包的 import/require 语句，解析实际引用的符号（处理路径别名、包名映射）
  3. 若 A 包导出的符号被 B 包 import 使用，则 A 包中该符号不视为死代码
  4. 若符号仅被其他子包的死代码引用，仍标记为死代码，但在引用关系中标注跨包引用来源
- **AND** 跨包引用追踪结果写入每条死代码的 `crossPackageReferences` 字段，格式为：
```json
{
  "crossPackageReferences": [
    { "package": "@mono/utils", "symbol": "formatDate", "file": "packages/utils/src/date.ts", "line": 15 }
  ]
}
```
- **AND** 报告中标注"跨包引用追踪模式已启用，扫描范围覆盖所有子包"

#### Scenario: 跨包引用追踪性能保护
- **WHEN** Monorepo 包含超过 50 个子包
- **THEN** 系统输出警告"子包数量较多（{n}个），跨包引用追踪可能较慢"
- **AND** 采用增量构建符号表的方式，逐包解析导出映射后立即更新全局表，避免一次性加载所有包的符号

### Requirement: 动态调用模式识别增强
系统 SHALL 增强动态调用的识别能力，从简单的字符串字面量匹配升级为数据流分析，降低置信度误判。

#### Scenario: 数据流分析增强
- **WHEN** Phase 1 扫描检测到疑似动态调用的符号
- **THEN** 系统对疑似动态调用场景执行轻量级数据流分析：
  1. **变量值追踪**：若 `eval(variable)` 中的 `variable` 通过赋值链最终指向字符串常量（如 `const fn = "handler"; eval(fn)`），则追踪到实际函数名 `handler`，将其从"疑似死代码"中移除或提升 confidence
  2. **映射表追踪**：若函数被注册到映射表（如 `routes['/api'] = handler`），追踪映射表是否被遍历调用（如 `Object.values(routes).forEach(r => r(req))`），若被遍历调用则标记为"已通过映射表调用"，confidence 保持 medium
  3. **回调注册追踪**：若函数作为回调注册（如 `emitter.on('event', handler)`），追踪事件是否被触发（如 `emitter.emit('event')`），若事件被触发则标记为"已通过事件调用"
- **AND** 数据流分析结果写入 `confidenceReason` 字段，新增取值：
  - `dynamic_call_resolved`：动态调用已解析为具体符号，confidence 提升为 high
  - `dynamic_call_unresolved`：动态调用无法解析，confidence 保持 medium
  - `event_handler`：作为事件处理器注册，confidence 保持 medium
  - `callback_registered`：作为回调注册，confidence 保持 medium
- **AND** 数据流分析采用保守策略：追踪深度不超过 5 层赋值链，不跨函数边界追踪（避免过度分析导致性能问题）

#### Scenario: 数据流分析性能保护
- **WHEN** 项目代码量超过 10 万行
- **THEN** 数据流分析自动降级为仅分析当前文件内的赋值链（不跨文件追踪）
- **AND** 在报告中标注"数据流分析范围受限（仅当前文件）"

### Requirement: 测试文件死代码特殊处理
系统 SHALL 支持对测试文件内的死代码进行独立扫描和统计。

#### Scenario: 测试文件死代码扫描
- **WHEN** 用户指定 `--include-tests` 参数
- **THEN** 系统扫描测试文件内的死代码（如未使用的 mock、fixture、辅助函数）
- **AND** 测试文件内的死代码单独统计，不与主代码混合
- **AND** 报告中新增"测试文件死代码"章节，包含：
  - 测试文件死代码总数和行数
  - 按类型分布（未使用的 mock、未使用的 fixture、未使用的辅助函数等）
  - 独立的清理建议（测试文件死代码通常可安全删除）

#### Scenario: 测试文件死代码识别规则
- **WHEN** 扫描测试文件内的代码
- **THEN** 识别以下测试特有的死代码类型：
  - 未使用的 mock 函数/对象（定义但未在任何测试用例中使用）
  - 未使用的 fixture 数据（定义但未在任何测试用例中引用）
  - 未使用的测试辅助函数（定义但未被任何测试用例或 setup/teardown 调用）
  - 注释掉的测试用例（`describe.skip`、`it.skip`、`test.skip`、`@pytest.mark.skip`）
- **AND** 测试文件内的死代码 confidence 默认为 high（测试代码通常不被动态调用）

#### Scenario: 测试文件排除规则
- **WHEN** 用户未指定 `--include-tests` 参数
- **THEN** 系统默认排除测试文件目录（`__tests__/`、`tests/`、`test/`、`*.test.*`、`*.spec.*`、`*_test.*`）
- **AND** 排除逻辑与现有 `--exclude-paths` 参数合并，排除路径优先级高于 `--include-tests`

### Requirement: 交互式 HTML 报告
系统 SHALL 支持生成交互式 HTML 报告，提供过滤、排序、搜索等动态功能。

#### Scenario: 交互式 HTML 报告功能
- **WHEN** 输出格式为 HTML 且用户指定 `--interactive` 参数
- **THEN** 系统生成包含以下交互功能的 HTML 报告：
  1. **过滤控件**：按 confidence 类型（high/medium）、死代码类型（unused_function/unused_variable 等）、作者、存活天数区间筛选
  2. **排序控件**：按行数、存活天数、创建时间、死亡时间排序（升序/降序）
  3. **搜索框**：支持按名称、文件路径、commit message 关键词搜索
  4. **条目点击跳转**：点击死代码条目时，生成 IDE 可识别的链接（如 `vscode://file/{path}:{line}`），支持 VS Code、WebStorm、Sublime Text
- **AND** 交互功能使用纯 JavaScript 实现，不依赖外部 CDN 或框架
- **AND** 交互状态支持 URL 参数持久化（如 `?confidence=high&type=unused_function`）

#### Scenario: 交互式 HTML 报告性能
- **WHEN** 死代码条目超过 1000 条
- **THEN** 报告采用虚拟滚动技术，仅渲染可见区域的条目
- **AND** 初始加载时间不超过 2 秒（中等配置机器）

#### Scenario: 交互式 HTML 报告导出
- **WHEN** 用户在交互式报告中筛选出目标条目
- **THEN** 支持导出筛选结果为 CSV 或 JSON 格式
- **AND** 导出文件包含完整字段（ID、类型、名称、文件路径、行号、行数、confidence、confidenceReason、作者、存活天数）

### Requirement: 集成编辑器/IDE 快速修复
系统 SHALL 在报告中提供可执行的删除建议和脚本，方便开发者快速清理死代码。

#### Scenario: 删除建议生成
- **WHEN** 报告生成完毕
- **THEN** 系统为每类死代码生成可执行的删除建议：
  - **单文件删除**：输出 `rm <filepath>` 命令
  - **函数/变量删除**：输出 `sed -i '/<functionName>/d' <filepath>` 或更精确的行范围删除命令
  - **批量删除脚本**：生成 `.deadcode-cleanup.sh` 脚本，包含所有可安全删除（🟢 类）的命令
- **AND** 删除脚本默认以注释形式输出命令（需用户手动取消注释执行），避免误操作
- **AND** 脚本头部包含警告信息："请仔细审查以下命令，确认无误后再执行"

#### Scenario: IDE 配置文件生成
- **WHEN** 用户指定 `--ide-config` 参数
- **THEN** 系统生成 `.deadcode.json` 配置文件，包含：
```json
{
  "version": "1.0",
  "generatedAt": "2024-01-20T10:30:00Z",
  "items": [
    {
      "id": "DC-001",
      "type": "unused_function",
      "name": "legacyAuth",
      "file": "src/auth/legacy.ts",
      "line": 42,
      "confidence": "high",
      "action": "delete"
    }
  ]
}
```
- **AND** IDE 插件可读取该文件，在编辑器中标记死代码位置并提供快速修复建议

### Requirement: 死代码"复活预警"
系统 SHALL 检测近期重新出现的死代码符号，防止"复活"的代码被误删。

#### Scenario: 复活预警检测
- **WHEN** Phase 1 识别某符号为死代码
- **THEN** 系统通过 `git log -S "symbolName" --since="3 months ago"` 检查该符号在最近 3 个月是否有新增引用
- **AND** 若发现符号在最近 3 个月重新出现（被删除后又被添加，或被新的代码引用），标记为"⚡ 疑似回归"
- **AND** 复活预警结果写入 `revivalWarning` 字段：
```json
{
  "revivalWarning": {
    "detected": true,
    "reason": "symbol_reappeared",
    "recentCommit": "abc123",
    "recentDate": "2024-01-15",
    "recentAuthor": "zhangsan",
    "recentMessage": "feat: re-add legacy auth for backward compatibility"
  }
}
```

#### Scenario: 复活预警报告展示
- **WHEN** 存在复活预警的死代码
- **THEN** 在报告中单独列出"⚡ 疑似回归"章节
- **AND** 该章节的死代码默认归入 🔴 谨慎处理类别
- **AND** 清理建议中附加警告："此代码近期有新增引用，删除前请确认是否为回归需求"

#### Scenario: 复活预警时间范围配置
- **WHEN** 用户指定 `--revival-period` 参数
- **THEN** 系统使用用户指定的时间范围（如 `--revival-period 6months`）替代默认的 3 个月
- **AND** 支持的时间单位：days、weeks、months、years

### Requirement: 新增语言支持
系统 SHALL 扩展支持更多主流编程语言的死代码检测。

#### Scenario: Java 项目支持
- **WHEN** 扫描 Java 项目（检测到 `pom.xml`、`build.gradle`、`build.gradle.kts`）
- **THEN** 系统通过子进程调用 Java 生态工具进行 AST 解析：
  - 优先使用 `javaparser`（若项目依赖中包含）
  - 降级使用 `checkstyle` 的 unused imports 检查
  - 最终降级为通用正则扫描器
- **AND** 正确处理 Java 的可见性修饰符（public/protected/private/package-private）
- **AND** 正确处理 Spring 框架注解（`@Service`、`@Component`、`@Repository` 等标记的类排除）
- **AND** 正确处理 Lombok 注解（`@Data`、`@Getter`、`@Setter` 等生成的方法不算死代码）

#### Scenario: C# 项目支持
- **WHEN** 扫描 C# 项目（检测到 `*.csproj`、`*.sln`）
- **THEN** 系统通过子进程调用 `dotnet` CLI 或 Roslyn 分析器：
  - 优先使用 `dotnet format --verify-no-changes` 检查未使用的 using
  - 降级使用通用正则扫描器
- **AND** 正确处理 C# 的可见性修饰符（public/internal/protected/private）
- **AND** 正确处理 .NET 特性（`[Obsolete]` 标记的代码标记为废弃配置）

#### Scenario: Kotlin 项目支持
- **WHEN** 扫描 Kotlin 项目（检测到 `*.kt`、`*.kts`、`build.gradle.kts`）
- **THEN** 系统通过子进程调用 `detekt` 或 `ktlint`：
  - 优先使用 `detekt` 的 unused imports 和 unused functions 检查
  - 降级使用通用正则扫描器
- **AND** 正确处理 Kotlin 的可见性修饰符（public/internal/protected/private）
- **AND** 正确处理 Kotlin 特有模式（`companion object`、`object` 声明、扩展函数）

#### Scenario: Swift 项目支持
- **WHEN** 扫描 Swift 项目（检测到 `*.swift`、`Package.swift`、`*.xcodeproj`）
- **THEN** 系统通过子进程调用 `swiftlint` 或 SourceKit：
  - 优先使用 `swiftlint` 的 unused 检查规则
  - 降级使用通用正则扫描器
- **AND** 正确处理 Swift 的访问控制（open/public/internal/fileprivate/private）
- **AND** 正确处理 Swift 特有模式（`@objc` 标记、`@IBAction`、`@IBOutlet`）

#### Scenario: 新增语言工具链检测
- **WHEN** 扫描新增语言项目
- **THEN** 系统在初始化时检测对应工具链可用性：
  - Java：检查 `java`、`javac`、`mvn` 或 `gradle` 是否可用
  - C#：检查 `dotnet` 是否可用
  - Kotlin：检查 `kotlin`、`detekt` 是否可用
  - Swift：检查 `swift`、`swiftlint` 是否可用
- **AND** 工具链不可用时自动降级为通用正则扫描器并记录警告

### Requirement: 框架特定规则插件化
系统 SHALL 支持用户自定义框架特定的扫描规则，适应不同项目的技术栈。

#### Scenario: 自定义规则配置
- **WHEN** 用户在项目根目录创建 `.deadcode-rules.js` 文件
- **THEN** 系统加载该文件并应用自定义规则
- **AND** 规则文件格式：
```javascript
module.exports = {
  // 入口文件额外列表（除 package.json main/bin 外的入口）
  entryFiles: [
    'src/pages/**/*.tsx',  // Next.js pages 目录
    'src/app/**/*.tsx',    // Next.js app 目录
    'src/layouts/**/*.tsx', // 布局文件
  ],
  
  // 排除模式（追加到默认排除列表）
  excludePatterns: [
    '**/migrations/**',    // 数据库迁移文件
    '**/seeds/**',         // 种子数据
  ],
  
  // 疑似模式（匹配的符号标记为 confidence=medium）
  suspiciousPatterns: [
    { pattern: /^use[A-Z]/, reason: 'react_hook' },           // React hooks
    { pattern: /^getServerSideProps$/, reason: 'nextjs_ssr' }, // Next.js SSR
    { pattern: /^getStaticProps$/, reason: 'nextjs_ssg' },     // Next.js SSG
  ],
  
  // 装饰器/注解白名单（匹配的类/函数排除检测）
  decoratorWhitelist: [
    '@Injectable',   // Angular
    '@Controller',   // NestJS
    '@Module',       // NestJS
  ],
};
```

#### Scenario: 规则文件校验
- **WHEN** 加载 `.deadcode-rules.js` 文件
- **THEN** 系统校验文件格式和字段类型
- **AND** 校验失败时输出明确错误提示并忽略该文件（不中断扫描）
- **AND** 规则文件不支持动态代码执行（仅读取配置对象）

#### Scenario: 框架预设规则
- **WHEN** 用户指定 `--preset` 参数（如 `--preset nextjs`、`--preset nestjs`、`--preset angular`）
- **THEN** 系统加载内置的框架预设规则（与 `.deadcode-rules.js` 合并，用户规则优先级更高）
- **AND** 内置预设包含：nextjs、nestjs、angular、vue、react、express、fastapi、django、spring-boot

### Requirement: 配置白名单与忽略注释
系统 SHALL 支持通过配置和源码注释排除特定代码的死代码检测。

#### Scenario: 配置白名单
- **WHEN** 用户在 `.deadcodeignore` 文件中配置白名单规则
- **THEN** 系统跳过匹配的文件和符号
- **AND** `.deadcodeignore` 文件格式与 `.gitignore` 一致（支持通配符、取反规则）
- **AND** 示例：
```
# 忽略整个目录
src/legacy/

# 忽略特定文件
src/utils/compat.ts

# 忽略特定符号（通过注释）
# dead-code-ignore: legacyAuth,oldHelper

# 不忽略测试文件（覆盖默认排除）
!tests/
```

#### Scenario: 源码忽略注释
- **WHEN** 源码中包含忽略注释
- **THEN** 系统跳过注释标记的代码块：
  - **JavaScript/TypeScript**：`/* dead-code-ignore-next */` 或 `// dead-code-ignore-next-line`
  - **Python**：`# dead-code-ignore-next-line` 或 `# dead-code-ignore-start` ... `# dead-code-ignore-end`
  - **Go**：`// dead-code-ignore-next-line`
  - **Rust**：已有 `#[allow(dead_code)]`，无需额外注释
  - **Java/C#/Kotlin/Swift**：`// dead-code-ignore-next-line`
- **AND** 忽略注释仅对下一行或注释范围内的代码生效

#### Scenario: 忽略注释冲突处理
- **WHEN** 同时存在忽略注释和白名单规则
- **THEN** 忽略注释优先级高于白名单规则（注释是更细粒度的控制）
- **AND** 白名单规则优先级高于默认排除列表

### Requirement: 调试模式
系统 SHALL 提供详细的调试输出，帮助开发者理解死代码判定过程。

#### Scenario: 详细调试输出
- **WHEN** 用户指定 `--verbose` 或 `-v` 参数
- **THEN** 系统输出详细的调试信息到 stderr：
  - 每条死代码的判定过程（为何认为是死代码）
  - confidence 等级的判定依据（为何为 high/medium）
  - 引用关系追踪过程（哪些文件引用了该符号，哪些没有）
  - Git 考古过程（执行了哪些 git 命令，返回了什么结果）
  - 性能指标（每个阶段耗时、每个文件扫描耗时）
- **AND** 调试信息不影响正常报告输出（仅输出到 stderr）

#### Scenario: 调试信息格式
- **WHEN** 调试模式启用
- **THEN** 调试信息格式为：
```
[DEBUG] Phase 1: Scanning src/auth/legacy.ts
[DEBUG]   - Found function 'legacyAuth' at line 42-58
[DEBUG]   - Searching references to 'legacyAuth'...
[DEBUG]   - Found 0 references in 150 files
[DEBUG]   - Checking dynamic call patterns...
[DEBUG]   - No dynamic call patterns found
[DEBUG]   - Result: confidence=high, reason=unused_function
[DEBUG] Phase 1: Scanning completed in 1250ms
```
- **AND** 调试信息包含时间戳（可选，通过 `--verbose-timestamps` 启用）

#### Scenario: 调试日志文件
- **WHEN** 用户指定 `--debug-log <filepath>` 参数
- **THEN** 系统将调试信息同时写入指定文件
- **AND** 日志文件格式为 JSON Lines，便于后续分析

### Requirement: 版本化输出格式
系统 SHALL 对报告输出格式进行版本化管理，确保工具链兼容性。

#### Scenario: 报告版本号
- **WHEN** 生成报告
- **THEN** 报告头部包含 schema 版本号：
  - Markdown 格式：`<!-- dead-code-cemetery-schema: v1.0 -->`
  - HTML 格式：`<meta name="dead-code-cemetery-schema" content="v1.0">`
  - JSON 格式（流式输出）：`{"type": "meta", "schema": "v1.0", "generatedAt": "..."}`
- **AND** 版本号格式为 `v{major}.{minor}`，major 版本变更表示不兼容的格式变更

#### Scenario: 输出版本选择
- **WHEN** 用户指定 `--output-version v2` 参数
- **THEN** 系统使用指定版本的输出格式
- **AND** 若指定版本不存在，输出错误提示并使用默认版本
- **AND** 系统支持向后兼容：新版本系统可输出旧版本格式

#### Scenario: 版本兼容性检查
- **WHEN** 读取缓存文件（`.deadcodecache`）
- **THEN** 系统检查缓存文件的 schema 版本与当前版本是否兼容
- **AND** 兼容性规则：major 版本相同视为兼容，minor 版本不同仍兼容
- **AND** 不兼容时缓存失效，执行全量扫描

#### Scenario: 输出格式文档
- **WHEN** 用户指定 `--schema-doc` 参数
- **THEN** 系统输出当前版本的输出格式文档（JSON Schema 格式）
- **AND** 文档包含所有字段的类型、含义、取值范围说明
