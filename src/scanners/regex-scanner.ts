import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, relative, extname, basename } from 'node:path';
import { DeadCodeItem } from '../types.js';
import { SupportedLanguage } from '../analyzers/language-detector.js';

interface RegexPattern {
  language: SupportedLanguage;
  patterns: {
    function: RegExp;
    variable: RegExp;
    class: RegExp;
    import: RegExp;
    export: RegExp;
  };
}

interface ScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  languages: SupportedLanguage[];
}

let idCounter = 4000;

function generateId(): string {
  return `DC-${String(++idCounter).padStart(3, '0')}`;
}

const REGEX_PATTERNS: Record<SupportedLanguage, RegexPattern['patterns']> = {
  javascript: {
    function: /(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\(|(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?(?:function|\()/g,
    variable: /(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=/g,
    class: /(?:export\s+)?class\s+(\w+)/g,
    import: /import\s+(?:{[^}]+}|\w+)\s+from\s+['"][^'"]+['"]/g,
    export: /export\s+(?:default\s+)?(?:function|class|const|let|var)\s+(\w+)/g,
  },
  typescript: {
    function: /(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*(?:<[^>]*>)?\s*\(|(?:export\s+)?(?:const|let|var)\s+(\w+)\s*(?::\s*[^=]+)?\s*=\s*(?:async\s+)?(?:function|\()/g,
    variable: /(?:export\s+)?(?:const|let|var)\s+(\w+)\s*(?::\s*[^=]+)?\s*=/g,
    class: /(?:export\s+)?(?:abstract\s+)?class\s+(\w+)/g,
    import: /import\s+(?:type\s+)?(?:{[^}]+}|\w+)\s+from\s+['"][^'"]+['"]/g,
    export: /export\s+(?:default\s+)?(?:function|class|const|let|var|interface|type)\s+(\w+)/g,
  },
  python: {
    function: /(?:async\s+)?def\s+(\w+)\s*\(/g,
    variable: /^(\w+)\s*=/gm,
    class: /class\s+(\w+)\s*[\(:]/g,
    import: /(?:from\s+\S+\s+)?import\s+(\w+)/g,
    export: /^__all__\s*=/gm,
  },
  go: {
    function: /func\s+(?:\([^)]+\)\s+)?(\w+)\s*\(/g,
    variable: /(?:var|const)\s+(\w+)\s+/g,
    class: /type\s+(\w+)\s+struct\s*\{/g,
    import: /import\s+(?:\(\s*(?:[^)]+)\)|"([^"]+)")/g,
    export: /^[A-Z]\w+/gm,
  },
  rust: {
    function: /(?:pub\s+)?(?:async\s+)?fn\s+(\w+)\s*[\(<]/g,
    variable: /(?:pub\s+)?(?:let|const)\s+(?:mut\s+)?(\w+)\s*[:=]/g,
    class: /(?:pub\s+)?(?:struct|enum|trait)\s+(\w+)/g,
    import: /use\s+([^;]+);/g,
    export: /pub\s+(?:fn|struct|enum|trait|type)\s+(\w+)/g,
  },
  java: {
    function: /(?:public|private|protected)?\s*(?:static\s+)?(?:\w+(?:<[^>]+>)?)\s+(\w+)\s*\(/g,
    variable: /(?:public|private|protected)?\s*(?:static\s+)?(?:final\s+)?\w+(?:<[^>]+>)?\s+(\w+)\s*[=;]/g,
    class: /(?:public\s+)?(?:abstract\s+|final\s+)?class\s+(\w+)/g,
    import: /import\s+(?:static\s+)?[\w.]+\.(\w+)\s*;/g,
    export: /(?:public\s+)(?:class|interface|enum)\s+(\w+)/g,
  },
  csharp: {
    function: /(?:public|private|protected|internal)?\s*(?:static\s+)?(?:virtual\s+|override\s+|async\s+)*(?:\w+(?:<[^>]+>)?)\s+(\w+)\s*\(/g,
    variable: /(?:public|private|protected|internal)?\s*(?:static\s+)?\w+(?:<[^>]+>)?\s+(\w+)\s*[=;]/g,
    class: /(?:public\s+)?(?:abstract\s+|sealed\s+|static\s+|partial\s+)*class\s+(\w+)/g,
    import: /using\s+(?:static\s+)?[\w.]+\.(\w+)\s*;/g,
    export: /(?:public\s+)(?:class|interface|enum|struct)\s+(\w+)/g,
  },
  kotlin: {
    function: /(?:suspend\s+)?fun\s+(?:<[^>]+>\s+)?(\w+)\s*\(/g,
    variable: /(?:val|var)\s+(\w+)\s*(?::|=\s)/g,
    class: /(?:data\s+|sealed\s+|abstract\s+|open\s+)?class\s+(\w+)/g,
    import: /import\s+[\w.]+\.(\w+)/g,
    export: /(?:public\s+|open\s+)(?:class|fun|val|var)\s+(\w+)/g,
  },
  swift: {
    function: /(?:public\s+|private\s+|internal\s+)?(?:static\s+|class\s+)?func\s+(\w+)\s*\(/g,
    variable: /(?:let|var)\s+(\w+)\s*(?::\s|=)/g,
    class: /(?:public\s+)?(?:final\s+)?(?:class|struct|enum|protocol)\s+(\w+)/g,
    import: /import\s+(\w+)/g,
    export: /(?:public\s+)(?:class|struct|enum|func|var|let)\s+(\w+)/g,
  },
};

interface SymbolMatch {
  name: string;
  type: 'function' | 'variable' | 'class';
  file: string;
  line: number;
  column: number;
  isExported: boolean;
  match: RegExpExecArray;
}

function findSymbolsInContent(
  content: string,
  language: SupportedLanguage,
  filePath: string
): SymbolMatch[] {
  const symbols: SymbolMatch[] = [];
  const patterns = REGEX_PATTERNS[language];

  if (!patterns) return symbols;

  const lines = content.split('\n');

  const functionRegex = new RegExp(patterns.function.source, patterns.function.flags);
  const variableRegex = new RegExp(patterns.variable.source, patterns.variable.flags);
  const classRegex = new RegExp(patterns.class.source, patterns.class.flags);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    let match;
    while ((match = functionRegex.exec(line)) !== null) {
      const name = match[1] || match[2];
      if (name) {
        symbols.push({
          name,
          type: 'function',
          file: filePath,
          line: i + 1,
          column: match.index,
          isExported: line.includes('export') || line.includes('pub'),
          match,
        });
      }
    }

    while ((match = variableRegex.exec(line)) !== null) {
      const name = match[1];
      if (name && !['if', 'else', 'for', 'while', 'switch', 'case', 'return', 'import', 'export'].includes(name)) {
        symbols.push({
          name,
          type: 'variable',
          file: filePath,
          line: i + 1,
          column: match.index,
          isExported: line.includes('export') || line.includes('pub'),
          match,
        });
      }
    }

    while ((match = classRegex.exec(line)) !== null) {
      const name = match[1];
      if (name) {
        symbols.push({
          name,
          type: 'class',
          file: filePath,
          line: i + 1,
          column: match.index,
          isExported: line.includes('export') || line.includes('pub'),
          match,
        });
      }
    }
  }

  return symbols;
}

function findReferencesInContent(
  content: string,
  symbolNames: string[]
): Map<string, number> {
  const references = new Map<string, number>();

  for (const name of symbolNames) {
    const regex = new RegExp(`\\b${escapeRegex(name)}\\b`, 'g');
    const matches = content.match(regex);
    references.set(name, matches ? matches.length : 0);
  }

  return references;
}

function escapeRegex(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findUnusedSymbols(
  symbols: SymbolMatch[],
  allContents: Map<string, string>,
  excludeExports: boolean
): SymbolMatch[] {
  const symbolNames = symbols.map((s) => s.name);
  const referenceCounts = new Map<string, number>();

  for (const name of symbolNames) {
    referenceCounts.set(name, 0);
  }

  for (const [, content] of allContents) {
    const refs = findReferencesInContent(content, symbolNames);

    for (const [name, count] of refs) {
      const current = referenceCounts.get(name) || 0;
      referenceCounts.set(name, current + count);
    }
  }

  return symbols.filter((symbol) => {
    const count = referenceCounts.get(symbol.name) || 0;

    if (excludeExports && symbol.isExported) {
      return false;
    }

    return count <= 1;
  });
}

export function scanWithRegex(config: ScannerConfig): DeadCodeItem[] {
  const { projectPath, excludePaths, excludeExports, excludeTypes, languages } = config;

  const files = getSourceFiles(projectPath, excludePaths, languages);

  if (files.length === 0) {
    return [];
  }

  const allContents = new Map<string, string>();
  const allSymbols: SymbolMatch[] = [];

  for (const file of files) {
    try {
      const content = readFileSync(file, 'utf-8');
      const relativePath = relative(projectPath, file);
      allContents.set(relativePath, content);

      const ext = extname(file);
      const language = getLanguageForExtension(ext, languages);

      if (language) {
        const symbols = findSymbolsInContent(content, language, relativePath);
        allSymbols.push(...symbols);
      }
    } catch {
      // ignore read errors
    }
  }

  const unusedSymbols = findUnusedSymbols(allSymbols, allContents, excludeExports);

  const items: DeadCodeItem[] = [];

  for (const symbol of unusedSymbols) {
    let type: DeadCodeItem['type'];
    let confidence: 'high' | 'medium';
    let confidenceReason: string | undefined;

    switch (symbol.type) {
      case 'function':
        type = 'unused_function';
        break;
      case 'variable':
        type = 'unused_variable';
        break;
      case 'class':
        type = 'unused_variable';
        break;
      default:
        type = 'unused_variable';
    }

    if (symbol.isExported) {
      confidence = 'medium';
      confidenceReason = 'exported_unused';
    } else {
      confidence = 'high';
    }

    const content = allContents.get(symbol.file) || '';
    const lines = content.split('\n');
    const codeSnippet = lines.slice(symbol.line - 1, symbol.line + 2).join('\n');

    items.push({
      id: generateId(),
      type,
      name: symbol.name,
      file: symbol.file,
      startLine: symbol.line,
      endLine: symbol.line,
      lineCount: 1,
      confidence,
      confidenceReason,
      codeSnippet,
      referencedBy: [],
      references: [],
    });
  }

  return items;
}

function getLanguageForExtension(
  ext: string,
  detectedLanguages: SupportedLanguage[]
): SupportedLanguage | null {
  const extensionMap: Record<string, SupportedLanguage> = {
    '.js': 'javascript',
    '.jsx': 'javascript',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.ts': 'typescript',
    '.tsx': 'typescript',
    '.mts': 'typescript',
    '.cts': 'typescript',
    '.py': 'python',
    '.pyi': 'python',
    '.go': 'go',
    '.rs': 'rust',
  };

  const language = extensionMap[ext];

  if (language && detectedLanguages.includes(language)) {
    return language;
  }

  return null;
}

function getSourceFiles(
  projectPath: string,
  excludePaths: string[],
  languages: SupportedLanguage[]
): string[] {
  const files: string[] = [];
  const extensions = getExtensionsForLanguages(languages);

  function walk(dir: string) {
    try {
      const entries = require('node:fs').readdirSync(dir);

      for (const entry of entries) {
        const fullPath = join(dir, entry);
        const relativePath = relative(projectPath, fullPath);

        if (shouldExclude(relativePath, excludePaths)) {
          continue;
        }

        const stat = statSync(fullPath);

        if (stat.isDirectory()) {
          walk(fullPath);
        } else if (stat.isFile()) {
          const ext = extname(entry);
          if (extensions.has(ext)) {
            files.push(fullPath);
          }
        }
      }
    } catch {
      // ignore permission errors
    }
  }

  walk(projectPath);
  return files;
}

function getExtensionsForLanguages(languages: SupportedLanguage[]): Set<string> {
  const extensions = new Set<string>();

  for (const language of languages) {
    switch (language) {
      case 'javascript':
        extensions.add('.js');
        extensions.add('.jsx');
        extensions.add('.mjs');
        extensions.add('.cjs');
        break;
      case 'typescript':
        extensions.add('.ts');
        extensions.add('.tsx');
        extensions.add('.mts');
        extensions.add('.cts');
        break;
      case 'python':
        extensions.add('.py');
        extensions.add('.pyi');
        break;
      case 'go':
        extensions.add('.go');
        break;
      case 'rust':
        extensions.add('.rs');
        break;
    }
  }

  return extensions;
}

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
