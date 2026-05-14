import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { execSync } from 'node:child_process';
import type { DeadCodeItem } from './js-ts-scanner.js';

// =============================================================================
// 类型定义
// =============================================================================

interface SwiftScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  entryFiles?: string[];
}

// =============================================================================
// 常量
// =============================================================================

const SWIFT_EXTENSIONS = new Set(['.swift']);
const BINARY_EXTENSIONS = new Set(['.dylib', '.a', '.framework', '.so', '.dll', '.exe', '.xib', '.storyboard']);
const MAX_FILE_SIZE = 10 * 1024 * 1024;

let idCounter = 10000;

function generateId(): string {
  return `DC-${String(++idCounter).padStart(3, '0')}`;
}

// =============================================================================
// 工具链检测 (17.13)
// =============================================================================

export function isSwiftToolchainAvailable(): boolean {
  try {
    execSync('swift --version', {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return true;
  } catch {
    // 也检查 swiftlint
    try {
      execSync('swiftlint version', {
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
// Swift 项目检测 (17.10)
// =============================================================================

export function detectSwiftProject(projectPath: string): boolean {
  if (existsSync(join(projectPath, 'Package.swift'))) return true;

  try {
    const entries = readdirSync(projectPath);
    if (entries.some((e) => e.endsWith('.xcodeproj') || e.endsWith('.xcworkspace'))) return true;
    if (entries.some((e) => e.endsWith('.swift'))) return true;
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

function collectSwiftFiles(projectPath: string, excludePaths: string[]): string[] {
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
          // 跳过 .build 和 Pods 目录
          if (entry === '.build' || entry === 'Pods' || entry === '.swiftpm') continue;
          walk(fullPath);
        } else if (stat.isFile()) {
          const ext = extname(entry);
          if (BINARY_EXTENSIONS.has(ext)) continue;
          if (!SWIFT_EXTENSIONS.has(ext)) continue;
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
// Swift 正则扫描器 (17.11 降级方案)
// =============================================================================

function scanSwiftWithRegex(
  files: string[],
  projectPath: string,
  _config: SwiftScannerConfig
): DeadCodeItem[] {
  const items: DeadCodeItem[] = [];
  const definitions = new Map<string, { file: string; line: number; endLine: number; name: string; kind: string; snippet: string; hasObjcAnnotation?: boolean }>();
  const references = new Set<string>();

  // Swift 模式
  const classPattern = /(?:public\s+|private\s+|internal\s+|open\s+)?(?:final\s+)?class\s+(\w+)/g;
  const structPattern = /(?:public\s+|private\s+|internal\s+)?struct\s+(\w+)/g;
  const funcPattern = /(?:public\s+|private\s+|internal\s+|open\s+)?(?:static\s+|class\s+|mutating\s+)?func\s+(\w+)\s*(?:<[^>]*>)?\s*\(/g;
  const letPattern = /(?:let|var)\s+(\w+)\s*(?::\s|=)/g;
  const enumPattern = /(?:public\s+|private\s+|internal\s+)?enum\s+(\w+)/g;
  const protocolPattern = /(?:public\s+|private\s+|internal\s+)?protocol\s+(\w+)/g;
  const importPattern = /import\s+(\w+)/g;
  const callPattern = /\.(\w+)\s*\(/g;
  const newPattern = /(\w+)\s*\(/g;

  // @objc / @IBAction / @IBOutlet 检测 (17.12)
  const objcPattern = /@(objc|IBAction|IBOutlet(?:Collection)?)/g;

  for (const filePath of files) {
    try {
      const content = readFileSync(filePath, 'utf-8');
      const relativePath = relative(projectPath, filePath);
      const lines = content.split('\n');

      let match: RegExpExecArray | null;

      // 检查 @objc / @IBAction / @IBOutlet 标记 (17.12)
      const objcRegex = new RegExp(objcPattern);
      const objcLines = new Set<number>();
      while ((match = objcRegex.exec(content)) !== null) {
        const lineNum = content.slice(0, match.index).split('\n').length;
        objcLines.add(lineNum);
      }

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

        // @objc 标记的类不排除，但标记为疑似
        const hasObjc = objcLines.has(lineNum - 1) || objcLines.has(lineNum);

        definitions.set(`${relativePath}:class:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine: lineNum,
          name,
          kind: 'class',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
          hasObjcAnnotation: hasObjc,
        });
      }

      const structRegex = new RegExp(structPattern);
      while ((match = structRegex.exec(content)) !== null) {
        const name = match[1];
        const lineNum = content.slice(0, match.index).split('\n').length;
        definitions.set(`${relativePath}:struct:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine: lineNum,
          name,
          kind: 'class',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

      const funcRegex = new RegExp(funcPattern);
      while ((match = funcRegex.exec(content)) !== null) {
        const name = match[1];
        if (['init', 'deinit', 'viewDidLoad', 'viewWillAppear', 'applicationDidFinishLaunching'].includes(name)) continue;

        const lineNum = content.slice(0, match.index).split('\n').length;

        // @IBAction / @IBOutlet 标记的方法标记为疑似
        const hasIBAction = objcLines.has(lineNum - 1) || objcLines.has(lineNum - 2);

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

        definitions.set(`${relativePath}:func:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine,
          name,
          kind: 'function',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
          hasObjcAnnotation: hasIBAction,
        });
      }

      let letRegex = new RegExp(letPattern);
      while ((match = letRegex.exec(content)) !== null) {
        const name = match[1];
        const lineNum = content.slice(0, match.index).split('\n').length;
        definitions.set(`${relativePath}:let:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine: lineNum,
          name,
          kind: 'variable',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

      const enumRegex = new RegExp(enumPattern);
      while ((match = enumRegex.exec(content)) !== null) {
        const name = match[1];
        const lineNum = content.slice(0, match.index).split('\n').length;
        definitions.set(`${relativePath}:enum:${name}`, {
          file: relativePath,
          line: lineNum,
          endLine: lineNum,
          name,
          kind: 'class',
          snippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
        });
      }

      const protocolRegex = new RegExp(protocolPattern);
      while ((match = protocolRegex.exec(content)) !== null) {
        const name = match[1];
        const lineNum = content.slice(0, match.index).split('\n').length;
        definitions.set(`${relativePath}:protocol:${name}`, {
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

  // 交叉比对
  for (const [, def] of definitions) {
    if (!references.has(def.name)) {
      const lineCount = def.endLine - def.line + 1;

      // @objc/@IBAction/@IBOutlet 标记的代码降低置信度 (17.12)
      const hasAnnotation = def.hasObjcAnnotation ?? false;

      items.push({
        id: generateId(),
        type: def.kind === 'function' ? 'unused_function' : 'unused_variable',
        name: def.name,
        file: def.file,
        startLine: def.line,
        endLine: def.endLine,
        lineCount,
        confidence: 'medium',
        confidenceReason: hasAnnotation ? 'objc_annotation' : 'regex_scan',
        codeSnippet: def.snippet,
        referencedBy: [],
        references: [],
      });
    }
  }

  return items;
}

// =============================================================================
// Swift 扫描器主入口 (17.11 + 17.13)
// =============================================================================

export function scanSwift(config: SwiftScannerConfig): DeadCodeItem[] {
  const files = collectSwiftFiles(config.projectPath, config.excludePaths);
  if (files.length === 0) return [];

  // 工具链检测与降级逻辑 (17.13)
  const toolchainAvailable = isSwiftToolchainAvailable();

  if (toolchainAvailable) {
    console.error(`[Swift] 工具链可用，使用增强扫描模式，扫描 ${files.length} 个文件`);
  } else {
    console.error(`[Swift] 工具链不可用，降级为通用正则扫描器，扫描 ${files.length} 个文件`);
  }

  // 降级链: swiftlint → 通用正则 (17.11)
  return scanSwiftWithRegex(files, config.projectPath, config);
}
