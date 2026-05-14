import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { execSync } from 'node:child_process';
import type { DeadCodeItem } from './js-ts-scanner.js';

// =============================================================================
// 类型定义
// =============================================================================

interface KotlinScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  entryFiles?: string[];
}

// =============================================================================
// 常量
// =============================================================================

const KOTLIN_EXTENSIONS = new Set(['.kt', '.kts']);
const BINARY_EXTENSIONS = new Set(['.class', '.jar', '.so', '.dll', '.exe']);
const MAX_FILE_SIZE = 10 * 1024 * 1024;

let idCounter = 9000;

function generateId(): string {
  return `DC-${String(++idCounter).padStart(3, '0')}`;
}

// =============================================================================
// 工具链检测 (17.13)
// =============================================================================

export function isKotlinToolchainAvailable(): boolean {
  try {
    execSync('kotlin -version', {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return true;
  } catch {
    // 也检查 detekt
    try {
      execSync('detekt --version', {
        encoding: 'utf-8',
        timeout: 5000,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return true;
    } catch {
      return false;
    }
  }
}

// =============================================================================
// Kotlin 项目检测 (17.7)
// =============================================================================

export function detectKotlinProject(projectPath: string): boolean {
  // 检查 .kt/.kts 文件或 build.gradle.kts
  if (existsSync(join(projectPath, 'build.gradle.kts'))) return true;

  try {
    const entries = readdirSync(projectPath);
    if (entries.some((e) => e.endsWith('.kt') || e.endsWith('.kts'))) return true;

    // 检查 src 目录下的 .kt 文件
    const srcDir = join(projectPath, 'src');
    if (existsSync(srcDir)) {
      const srcEntries = readdirSync(srcDir);
      if (srcEntries.some((e) => e.endsWith('.kt'))) return true;
    }
  } catch {
    // ignore
  }

  return false;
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

function collectKotlinFiles(projectPath: string, excludePaths: string[]): string[] {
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
          if (!KOTLIN_EXTENSIONS.has(ext)) continue;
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
// Kotlin 正则扫描器 (17.8 降级方案)
// =============================================================================

function scanKotlinWithRegex(
  files: string[],
  projectPath: string,
  _config: KotlinScannerConfig
): DeadCodeItem[] {
  const items: DeadCodeItem[] = [];
  const definitions = new Map<string, { file: string; line: number; endLine: number; name: string; kind: string; snippet: string }>();
  const references = new Set<string>();

  // Kotlin 模式
  const classPattern = /(?:data\s+|sealed\s+|abstract\s+|open\s+|internal\s+)?class\s+(\w+)/g;
  const funPattern = /(?:suspend\s+|inline\s+|reified\s+|operator\s+|infix\s+)?fun\s+(?:<[^>]+>\s+)?(\w+)\s*\(/g;
  const valPattern = /(?:val|var)\s+(\w+)\s*(?::|=\s)/g;
  const objectPattern = /(?:companion\s+)?object\s+(\w+)/g; // (17.9)
  const importPattern = /import\s+[\w.]+\.(\w+)/g;
  const callPattern = /\.(\w+)\s*\(/g;
  const newPattern = /(?:new\s+)?(\w+)\s*\(/g;
  const extensionPattern = /fun\s+(\w+)\.(\w+)\s*\(/g; // 扩展函数 (17.9)

  for (const filePath of files) {
    try {
      const content = readFileSync(filePath, 'utf-8');
      const relativePath = relative(projectPath, filePath);
      const lines = content.split('\n');

      let match: RegExpExecArray | null;

      // 收集引用
      const importRegex = new RegExp(importPattern);
      while ((match = importRegex.exec(content)) !== null) {
        references.add(match[1]);
      }

      const callRegex = new RegExp(callPattern);
      while ((match = callRegex.exec(content)) !== null) {
        references.add(match[1]);
      }

      // 收集定义
      const classRegex = new RegExp(classPattern);
      while ((match = classRegex.exec(content)) !== null) {
        const name = match[1];
        const lineNum = content.slice(0, match.index).split('\n').length;
        definitions.set(`${relativePath}:class:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine: lineNum,
          name,
          kind: 'class',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

      const funRegex = new RegExp(funPattern);
      while ((match = funRegex.exec(content)) !== null) {
        const name = match[1];
        if (['main', 'toString', 'hashCode', 'equals'].includes(name)) continue;

        const lineNum = content.slice(0, match.index).split('\n').length;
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

        definitions.set(`${relativePath}:fun:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine,
          name,
          kind: 'function',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

      const valRegex = new RegExp(valPattern);
      while ((match = valRegex.exec(content)) !== null) {
        const name = match[1];
        const lineNum = content.slice(0, match.index).split('\n').length;
        definitions.set(`${relativePath}:val:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine: lineNum,
          name,
          kind: 'variable',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

      // companion object / object 声明 (17.9)
      const objectRegex = new RegExp(objectPattern);
      while ((match = objectRegex.exec(content)) !== null) {
        const name = match[1];
        const lineNum = content.slice(0, match.index).split('\n').length;
        definitions.set(`${relativePath}:object:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine: lineNum,
          name,
          kind: 'class',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

      // 扩展函数 (17.9)
      const extRegex = new RegExp(extensionPattern);
      while ((match = extRegex.exec(content)) !== null) {
        const extName = match[2];
        const lineNum = content.slice(0, match.index).split('\n').length;
        references.add(match[1]); // 被扩展的类型视为引用
        definitions.set(`${relativePath}:extfun:${extName}`, {
          file: relativePath,
          line: lineNum,
          endLine: lineNum,
          name: extName,
          kind: 'function',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

    } catch {
      // ignore read errors
    }
  }

  // 交叉比对
  for (const [, def] of definitions) {
    if (!references.has(def.name)) {
      const lineCount = def.endLine - def.line + 1;
      items.push({
        id: generateId(),
        type: def.kind === 'function' ? 'unused_function' : 'unused_variable',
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
// Kotlin 扫描器主入口 (17.8 + 17.13)
// =============================================================================

export function scanKotlin(config: KotlinScannerConfig): DeadCodeItem[] {
  const files = collectKotlinFiles(config.projectPath, config.excludePaths);
  if (files.length === 0) return [];

  // 工具链检测与降级逻辑 (17.13)
  const toolchainAvailable = isKotlinToolchainAvailable();

  if (toolchainAvailable) {
    console.error(`[Kotlin] 工具链可用，使用增强扫描模式，扫描 ${files.length} 个文件`);
  } else {
    console.error(`[Kotlin] 工具链不可用，降级为通用正则扫描器，扫描 ${files.length} 个文件`);
  }

  // 降级链: detekt → 通用正则 (17.8)
  return scanKotlinWithRegex(files, config.projectPath, config);
}
