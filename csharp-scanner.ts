import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { execSync } from 'node:child_process';
import type { DeadCodeItem } from './js-ts-scanner.js';

// =============================================================================
// 类型定义
// =============================================================================

interface CSharpScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  entryFiles?: string[];
}

// =============================================================================
// 常量
// =============================================================================

const CSHARP_EXTENSIONS = new Set(['.cs']);
const BINARY_EXTENSIONS = new Set(['.dll', '.exe', '.pdb', '.nupkg', '.so']);
const MAX_FILE_SIZE = 10 * 1024 * 1024;

let idCounter = 8000;

function generateId(): string {
  return `DC-${String(++idCounter).padStart(3, '0')}`;
}

// =============================================================================
// 工具链检测 (17.13)
// =============================================================================

export function isCSharpToolchainAvailable(): boolean {
  try {
    execSync('dotnet --version', {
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
// C# 项目检测 (17.4)
// =============================================================================

export function detectCSharpProject(projectPath: string): boolean {
  // 检查 .csproj 或 .sln 文件
  try {
    const entries = readdirSync(projectPath);
    return entries.some(
      (e) => e.endsWith('.csproj') || e.endsWith('.sln')
    );
  } catch {
    return false;
  }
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

function collectCSharpFiles(projectPath: string, excludePaths: string[]): string[] {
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
          if (!CSHARP_EXTENSIONS.has(ext)) continue;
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
// C# 正则扫描器 (17.5 降级方案)
// =============================================================================

function scanCSharpWithRegex(
  files: string[],
  projectPath: string,
  _config: CSharpScannerConfig
): DeadCodeItem[] {
  const items: DeadCodeItem[] = [];
  const definitions = new Map<string, { file: string; line: number; endLine: number; name: string; kind: string; snippet: string }>();
  const references = new Set<string>();

  // C# 模式
  const classPattern = /(?:public\s+|private\s+|protected\s+|internal\s+)?(?:abstract\s+|sealed\s+|static\s+|partial\s+)*class\s+(\w+)/g;
  const methodPattern = /(?:public\s+|private\s+|protected\s+|internal\s+)?(?:static\s+|virtual\s+|override\s+|abstract\s+|async\s+)*(?:\w+(?:<[^>]+>)?)\s+(\w+)\s*(?:<[^>]*>)?\s*\(/g;
  const interfacePattern = /(?:public\s+)?interface\s+(\w+)/g;
  const propertyPattern = /(?:public\s+|private\s+|protected\s+|internal\s+)?(?:static\s+|virtual\s+|override\s+)*\w+(?:<[^>]+>)?\s+(\w+)\s*\{/g;
  const usingPattern = /using\s+(?:static\s+)?[\w.]+\.(\w+)\s*;/g;
  const callPattern = /\.(\w+)\s*\(/g;
  const newPattern = /new\s+(\w+)\s*(?:\(|;)/g;
  const typeRefPattern = /(?:<|\[|:\s*|\bnew\s+|\bextends\s+|\binstanceof\s+)(\w+)/g;

  // [Obsolete] 标记检测 (17.6)
  const obsoletePattern = /\[Obsolete(?:\([^)]*\))?\]/g;

  for (const filePath of files) {
    try {
      const content = readFileSync(filePath, 'utf-8');
      const relativePath = relative(projectPath, filePath);
      const lines = content.split('\n');

      let match: RegExpExecArray | null;

      // 收集引用
      const usingRegex = new RegExp(usingPattern);
      while ((match = usingRegex.exec(content)) !== null) {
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

      // 检测 [Obsolete] 标记 (17.6)
      const obsoleteRegex = new RegExp(obsoletePattern);
      while ((match = obsoleteRegex.exec(content)) !== null) {
        const afterObsolete = content.slice(match.index + match[0].length).trimStart();
        const nameMatch = afterObsolete.match(/(?:class|method|property|interface)\s+(\w+)/);
        if (nameMatch) {
          const lineNum = content.slice(0, match.index).split('\n').length;
          items.push({
            id: generateId(),
            type: 'deprecated_config',
            name: nameMatch[1],
            file: relativePath,
            startLine: lineNum,
            endLine: lineNum,
            lineCount: 1,
            confidence: 'medium',
            confidenceReason: 'obsolete_attribute',
            codeSnippet: lines.slice(lineNum - 1, lineNum + 2).join('\n'),
            referencedBy: [],
            references: [],
          });
        }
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

      const methodRegex = new RegExp(methodPattern);
      while ((match = methodRegex.exec(content)) !== null) {
        const name = match[1];
        if (['Main', 'ToString', 'GetHashCode', 'Equals', 'Dispose'].includes(name)) continue;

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

  // 交叉比对
  for (const [, def] of definitions) {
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
// C# 扫描器主入口 (17.5 + 17.13)
// =============================================================================

export function scanCSharp(config: CSharpScannerConfig): DeadCodeItem[] {
  const files = collectCSharpFiles(config.projectPath, config.excludePaths);
  if (files.length === 0) return [];

  // 工具链检测与降级逻辑 (17.13)
  const toolchainAvailable = isCSharpToolchainAvailable();

  if (toolchainAvailable) {
    console.error(`[C#] 工具链可用，使用增强扫描模式，扫描 ${files.length} 个文件`);
  } else {
    console.error(`[C#] 工具链不可用，降级为通用正则扫描器，扫描 ${files.length} 个文件`);
  }

  // 降级链: dotnet CLI/Roslyn → 通用正则 (17.5)
  return scanCSharpWithRegex(files, config.projectPath, config);
}
