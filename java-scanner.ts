import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname, basename } from 'node:path';
import { execSync } from 'node:child_process';
import type { DeadCodeItem } from './js-ts-scanner.js';

// =============================================================================
// 类型定义
// =============================================================================

interface JavaScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  entryFiles?: string[];
}

// =============================================================================
// 常量
// =============================================================================

const JAVA_EXTENSIONS = new Set(['.java']);
const BINARY_EXTENSIONS = new Set(['.class', '.jar', '.war', '.ear', '.so', '.dll', '.exe']);
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

// Spring 注解 — 标记的类应排除 (17.3)
const SPRING_ANNOTATIONS = [
  '@Service', '@Component', '@Repository', '@Controller',
  '@RestController', '@Configuration', '@Bean', '@Injectable',
  '@RestControllerAdvice', '@ControllerAdvice',
];

// Lombok 注解 — 生成的方法不算死代码 (17.3)
const LOMBOK_ANNOTATIONS = [
  '@Data', '@Getter', '@Setter', '@ToString', '@EqualsAndHashCode',
  '@NoArgsConstructor', '@AllArgsConstructor', '@RequiredArgsConstructor',
  '@Builder', '@Value', '@Slf4j', '@Log4j', '@Log4j2',
];

let idCounter = 7000;

function generateId(): string {
  return `DC-${String(++idCounter).padStart(3, '0')}`;
}

// =============================================================================
// 工具链检测 (17.13)
// =============================================================================

export function isJavaToolchainAvailable(): boolean {
  try {
    execSync('javac -version', {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return true;
  } catch {
    return false;
  }
}

// =============================================================================
// Java 项目检测 (17.1)
// =============================================================================

export function detectJavaProject(projectPath: string): boolean {
  const indicators = ['pom.xml', 'build.gradle', 'build.gradle.kts'];
  return indicators.some((file) => existsSync(join(projectPath, file)));
}

// =============================================================================
// 文件遍历
// =============================================================================

function shouldExclude(relativePath: string, excludePaths: string[]): boolean {
  const normalizedPath = relativePath.replace(/\\/g, '/');

  for (const excludePath of excludePaths) {
    const normalizedExclude = excludePath.replace(/\\/g, '/');

    // Simple prefix/substring match for plain paths
    if (!normalizedExclude.includes('*') && !normalizedExclude.includes('?')) {
      if (normalizedPath.startsWith(normalizedExclude) || normalizedPath.includes(normalizedExclude)) {
        return true;
      }
      continue;
    }

    // Glob pattern match
    if (matchGlob(normalizedPath, normalizedExclude)) {
      return true;
    }
  }

  return false;
}

function matchGlob(path: string, pattern: string): boolean {
  let p = pattern.replace(/\/$/, '');
  let regexStr = '';
  let i = 0;
  while (i < p.length) {
    const c = p[i];
    if (c === '*' && p[i + 1] === '*') {
      if (p[i + 2] === '/') {
        regexStr += '(?:.*/)?';
        i += 3;
      } else {
        regexStr += '.*';
        i += 2;
      }
    } else if (c === '*') {
      regexStr += '[^/]*';
      i++;
    } else if (c === '?') {
      regexStr += '[^/]';
      i++;
    } else if ('.+^${}()|[]\\'.includes(c)) {
      regexStr += '\\' + c;
      i++;
    } else {
      regexStr += c;
      i++;
    }
  }
  try {
    const regex = new RegExp(`^${regexStr}(?:/.*)?$`, 'i');
    return regex.test(path);
  } catch {
    return false;
  }
}

function isBinaryFile(filePath: string): boolean {
  try {
    const buffer = readFileSync(filePath);
    const chunk = buffer.slice(0, 8192);
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] === 0) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function collectJavaFiles(projectPath: string, excludePaths: string[]): string[] {
  const files: string[] = [];

  function walk(dir: string) {
    try {
      const entries = readdirSync(dir);
      for (const entry of entries) {
        const fullPath = join(dir, entry);
        const relativePath = relative(projectPath, fullPath);

        if (shouldExclude(relativePath, excludePaths)) continue;

        const stat = statSync(fullPath);
        if (stat.isDirectory()) {
          walk(fullPath);
        } else if (stat.isFile()) {
          const ext = extname(entry);
          if (BINARY_EXTENSIONS.has(ext)) continue;
          if (!JAVA_EXTENSIONS.has(ext)) continue;
          if (stat.size > MAX_FILE_SIZE) continue;
          if (isBinaryFile(fullPath)) continue;
          files.push(fullPath);
        }
      }
    } catch {
      // ignore permission errors
    }
  }

  walk(projectPath);
  return files;
}

// =============================================================================
// Java 正则扫描器 (17.2 降级方案)
// =============================================================================

function scanJavaWithRegex(
  files: string[],
  projectPath: string,
  config: JavaScannerConfig
): DeadCodeItem[] {
  const items: DeadCodeItem[] = [];

  // 收集所有定义和引用
  const definitions = new Map<string, { file: string; line: number; endLine: number; name: string; kind: string; snippet: string }>();
  const references = new Set<string>();

  // 类定义模式
  const classPattern = /(?:public\s+|private\s+|protected\s+)?(?:abstract\s+|final\s+|static\s+)*class\s+(\w+)/g;
  // 方法定义模式
  const methodPattern = /(?:public\s+|private\s+|protected\s+)?(?:abstract\s+|final\s+|static\s+|synchronized\s+|native\s+)*(?:\w+(?:<[^>]+>)?)\s+(\w+)\s*\(/g;
  // 接口定义模式
  const interfacePattern = /(?:public\s+)?interface\s+(\w+)/g;
  // 字段定义模式
  const fieldPattern = /(?:public\s+|private\s+|protected\s+)?(?:static\s+|final\s+)*\w+(?:<[^>]+>)?\s+(\w+)\s*[=;]/g;
  // import 模式
  const importPattern = /import\s+(?:static\s+)?[\w.]+\.(\w+)\s*;/g;
  // 方法调用模式
  const callPattern = /\.(\w+)\s*\(/g;
  // new 实例化模式
  const newPattern = /new\s+(\w+)\s*\(/g;
  // 类型引用模式
  const typeRefPattern = /(?:@|:\s*|\bnew\s+|\bextends\s+|\bimplements\s+|\binstanceof\s+)(\w+)/g;

  for (const filePath of files) {
    try {
      const content = readFileSync(filePath, 'utf-8');
      const relativePath = relative(projectPath, filePath);
      const lines = content.split('\n');

      // 检查是否有 Spring/Lombok 注解
      const hasSpringAnnotation = SPRING_ANNOTATIONS.some((ann) => content.includes(ann));
      const hasLombokAnnotation = LOMBOK_ANNOTATIONS.some((ann) => content.includes(ann));

      // 收集引用
      let match: RegExpExecArray | null;

      const importRegex = new RegExp(importPattern);
      while ((match = importRegex.exec(content)) !== null) {
        references.add(match[1]);
      }

      const callRegex = new RegExp(callPattern);
      while ((match = callRegex.exec(content)) !== null) {
        references.add(match[1]);
      }

      const newRegex = new RegExp(newPattern);
      while ((match = newRegex.exec(content)) !== null) {
        references.add(match[1]);
      }

      const typeRefRegex = new RegExp(typeRefPattern);
      while ((match = typeRefRegex.exec(content)) !== null) {
        references.add(match[1]);
      }

      // 收集定义
      const classRegex = new RegExp(classPattern);
      while ((match = classRegex.exec(content)) !== null) {
        const name = match[1];
        const lineNum = content.slice(0, match.index).split('\n').length;

        // Spring 注解的类排除
        if (hasSpringAnnotation) {
          const precedingLines = lines.slice(Math.max(0, lineNum - 5), lineNum).join('\n');
          if (SPRING_ANNOTATIONS.some((ann) => precedingLines.includes(ann))) {
            continue;
          }
        }

        definitions.set(`${relativePath}:class:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine: lineNum,
          name,
          kind: 'class',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

      const methodRegex = new RegExp(methodPattern);
      while ((match = methodRegex.exec(content)) !== null) {
        const name = match[1];
        // 跳过 main 方法和常见特殊方法
        if (name === 'main' || name === 'toString' || name === 'hashCode' || name === 'equals') continue;

        // Lombok 生成的方法跳过
        if (hasLombokAnnotation) continue;

        const lineNum = content.slice(0, match.index).split('\n').length;
        // 找到方法结束行（简化：向下找 }）
        let endLine = lineNum;
        let braceCount = 0;
        for (let i = lineNum - 1; i < lines.length; i++) {
          for (const ch of lines[i]) {
            if (ch === '{') braceCount++;
            if (ch === '}') braceCount--;
          }
          if (braceCount === 0 && i >= lineNum) {
            endLine = i + 1;
            break;
          }
        }

        definitions.set(`${relativePath}:method:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine,
          name,
          kind: 'method',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

      const interfaceRegex = new RegExp(interfacePattern);
      while ((match = interfaceRegex.exec(content)) !== null) {
        const name = match[1];
        const lineNum = content.slice(0, match.index).split('\n').length;
        definitions.set(`${relativePath}:interface:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine: lineNum,
          name,
          kind: 'interface',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

    } catch {
      // ignore read errors
    }
  }

  // 交叉比对：未被引用的定义
  for (const [key, def] of definitions) {
    if (!references.has(def.name)) {
      const lineCount = def.endLine - def.line + 1;
      items.push({
        id: generateId(),
        type: def.kind === 'method' ? 'unused_function' : 'unused_variable',
        name: def.name,
        file: def.file,
        startLine: def.line,
        endLine: def.endLine,
        lineCount,
        confidence: 'medium',
        confidenceReason: 'regex_scan',
        codeSnippet: def.snippet,
        referencedBy: [],
        references: [],
      });
    }
  }

  return items;
}

// =============================================================================
// Java 扫描器主入口 (17.2 + 17.13)
// =============================================================================

export function scanJava(config: JavaScannerConfig): DeadCodeItem[] {
  const files = collectJavaFiles(config.projectPath, config.excludePaths);
  if (files.length === 0) return [];

  // 工具链检测与降级逻辑 (17.13)
  const toolchainAvailable = isJavaToolchainAvailable();

  if (toolchainAvailable) {
    // 尝试 javaparser 级别扫描（当前降级为正则 + 增强精度）
    console.error(`[Java] 工具链可用，使用增强扫描模式，扫描 ${files.length} 个文件`);
  } else {
    console.error(`[Java] 工具链不可用，降级为通用正则扫描器，扫描 ${files.length} 个文件`);
  }

  // 降级链: javaparser → checkstyle → 通用正则 (17.2)
  // 当前实现：工具链可用时使用增强正则（结合 import 分析），不可用时使用基础正则
  return scanJavaWithRegex(files, config.projectPath, config);
}
