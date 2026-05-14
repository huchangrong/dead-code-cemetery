# Dead Code Cemetery 🪦

> 死代码墓地：将死代码检测与 Git 历史考古结合，以叙事化的「墓志铭」报告呈现，让开发者在删除前真正理解每段死代码的前世今生。

## 特色功能

- **多语言支持**: JavaScript/TypeScript, Python, Go, Rust, Java, C#, Kotlin, Swift
- **Git 历史考古**: 深入 Git 历史，还原每段死代码的变更记录
- **墓志铭报告**: 叙事化风格，让删除代码不再冰冷
- **跨包追踪**: Monorepo 跨包引用分析
- **增量扫描**: 缓存机制，仅重新扫描变更文件
- **交互式报告**: 虚拟滚动、实时搜索、过滤排序
- **IDE 集成**: 自动生成配置文件和清理脚本
- **复活预警**: 防止误删正在被重新启用的代码
- **框架规则**: React/Vue/Angular/Nest/Spring 等框架预设

## 快速开始

```bash
# 基础扫描
npx dead-code-cemetery --projectPath /path/to/project

# 指定语言 + HTML 输出
npx dead-code-cemetery --projectPath ./my-app --language typescript --outputFormat html

# 交互式报告
npx dead-code-cemetery --projectPath ./my-app --interactive

# Monorepo 跨包分析
npx dead-code-cemetery --projectPath ./monorepo --perPackage --ideConfig
```

## 技术文档

详见 [docs/dead-code-cemetery.md](docs/dead-code-cemetery.md)

## 开发

```bash
npm install
npm run build    # TypeScript 编译
npm test         # 运行测试
npm start        # 运行（ts-node）
```

## 许可证

MIT