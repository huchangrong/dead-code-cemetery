import { execSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, relative, extname, basename, dirname } from 'node:path';
import { DeadCodeItem } from './js-ts-scanner.js';

interface GoSymbol {
  name: string;
  type: 'function' | 'variable' | 'type' | 'struct';
  file: string;
  startLine: number;
  endLine: number;
  isExported: boolean;
  package: string;
}

interface GoScanResult {
  symbols: GoSymbol[];
  unusedSymbols: GoSymbol[];
  errors: string[];
}

interface ScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
}

let idCounter = 2000;

function generateId(): string {
  return `DC-${String(++idCounter).padStart(3, '0')}`;
}

function checkGoAvailable(): { available: boolean; version?: string } {
  try {
    const version = execSync('go version', {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();

    return { available: true, version };
  } catch {
    return { available: false };
  }
}

function findGoModule(projectPath: string): string | null {
  const goModPath = join(projectPath, 'go.mod');

  if (existsSync(goModPath)) {
    try {
      const content = readFileSync(goModPath, 'utf-8');
      const moduleMatch = content.match(/^module\s+(.+)$/m);
      if (moduleMatch) {
        return moduleMatch[1].trim();
      }
    } catch {
      // ignore errors
    }
  }

  return null;
}

function scanWithGoTools(projectPath: string): GoScanResult {
  const symbols: GoSymbol[] = [];
  const unusedSymbols: GoSymbol[] = [];
  const errors: string[] = [];

  try {
    const vetResult = execSync('go vet ./...', {
      cwd: projectPath,
      encoding: 'utf-8',
      timeout: 60000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const unusedMatches = vetResult.match(/(\w+) declared but not used/g);
    if (unusedMatches) {
      for (const match of unusedMatches) {
        const name = match.replace(' declared but not used', '');
        unusedSymbols.push({
          name,
          type: 'variable',
          file: '',
          startLine: 0,
          endLine: 0,
          isExported: /^[A-Z]/.test(name),
          package: '',
        });
      }
    }
  } catch (error) {
    errors.push(`go vet failed: ${error}`);
  }

  try {
    const listResult = execSync('go list -json ./...', {
      cwd: projectPath,
      encoding: 'utf-8',
      timeout: 60000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const packages = listResult.split('\n}\n').filter(Boolean);

    for (const pkgJson of packages) {
      try {
        const pkg = JSON.parse(pkgJson + '}');

        if (pkg.GoFiles) {
          for (const file of pkg.GoFiles) {
            const filePath = join(pkg.Dir, file);
            const relativePath = relative(projectPath, filePath);

            const fileSymbols = parseGoFile(filePath, relativePath, pkg.Name);
            symbols.push(...fileSymbols);
          }
        }
      } catch {
        // ignore parse errors
      }
    }
  } catch (error) {
    errors.push(`go list failed: ${error}`);
  }

  return { symbols, unusedSymbols, errors };
}

function parseGoFile(filePath: string, relativePath: string, packageName: string): GoSymbol[] {
  const symbols: GoSymbol[] = [];

  try {
    const content = readFileSync(filePath, 'utf-8');
    const lines = content.split('\n');

    const funcPattern = /^func\s+(?:\([^)]+\)\s+)?(\w+)\s*\(/;
    const typePattern = /^type\s+(\w+)\s+/;
    const varPattern = /^var\s+(\w+)\s+/;
    const constPattern = /^const\s+(\w+)\s+/;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      const funcMatch = line.match(funcPattern);
      if (funcMatch) {
        const name = funcMatch[1];
        symbols.push({
          name,
          type: 'function',
          file: relativePath,
          startLine: i + 1,
          endLine: i + 1,
          isExported: /^[A-Z]/.test(name),
          package: packageName,
        });
        continue;
      }

      const typeMatch = line.match(typePattern);
      if (typeMatch) {
        const name = typeMatch[1];
        const isStruct = line.includes('struct {');
        symbols.push({
          name,
          type: isStruct ? 'struct' : 'type',
          file: relativePath,
          startLine: i + 1,
          endLine: i + 1,
          isExported: /^[A-Z]/.test(name),
          package: packageName,
        });
        continue;
      }

      const varMatch = line.match(varPattern);
      if (varMatch) {
        const name = varMatch[1];
        symbols.push({
          name,
          type: 'variable',
          file: relativePath,
          startLine: i + 1,
          endLine: i + 1,
          isExported: /^[A-Z]/.test(name),
          package: packageName,
        });
        continue;
      }

      const constMatch = line.match(constPattern);
      if (constMatch) {
        const name = constMatch[1];
        symbols.push({
          name,
          type: 'variable',
          file: relativePath,
          startLine: i + 1,
          endLine: i + 1,
          isExported: /^[A-Z]/.test(name),
          package: packageName,
        });
      }
    }
  } catch {
    // ignore file read errors
  }

  return symbols;
}

function scanWithRegex(projectPath: string): GoScanResult {
  const symbols: GoSymbol[] = [];
  const errors: string[] = [];

  function walk(dir: string) {
    try {
      const entries = require('node:fs').readdirSync(dir);

      for (const entry of entries) {
        const fullPath = join(dir, entry);
        const relativePath = relative(projectPath, fullPath);

        const stat = statSync(fullPath);

        if (stat.isDirectory()) {
          if (!entry.startsWith('.') && entry !== 'vendor' && entry !== 'node_modules') {
            walk(fullPath);
          }
        } else if (stat.isFile() && extname(entry) === '.go') {
          const fileSymbols = parseGoFile(fullPath, relativePath, '');
          symbols.push(...fileSymbols);
        }
      }
    } catch {
      // ignore permission errors
    }
  }

  walk(projectPath);

  return {
    symbols,
    unusedSymbols: [],
    errors,
  };
}

function findUnusedSymbols(
  symbols: GoSymbol[],
  projectPath: string
): GoSymbol[] {
  const usedNames = new Set<string>();

  function walk(dir: string) {
    try {
      const entries = require('node:fs').readdirSync(dir);

      for (const entry of entries) {
        const fullPath = join(dir, entry);
        const stat = statSync(fullPath);

        if (stat.isDirectory()) {
          if (!entry.startsWith('.') && entry !== 'vendor' && entry !== 'node_modules') {
            walk(fullPath);
          }
        } else if (stat.isFile() && extname(entry) === '.go') {
          try {
            const content = readFileSync(fullPath, 'utf-8');

            for (const symbol of symbols) {
              if (content.includes(symbol.name)) {
                usedNames.add(symbol.name);
              }
            }
          } catch {
            // ignore read errors
          }
        }
      }
    } catch {
      // ignore permission errors
    }
  }

  walk(projectPath);

  return symbols.filter((symbol) => !usedNames.has(symbol.name));
}

export function scanGo(config: ScannerConfig): DeadCodeItem[] {
  const { projectPath, excludePaths, excludeExports, excludeTypes } = config;

  const go = checkGoAvailable();

  if (!go.available) {
    return [];
  }

  let result: GoScanResult;

  const hasGoMod = existsSync(join(projectPath, 'go.mod'));

  if (hasGoMod) {
    result = scanWithGoTools(projectPath);
  } else {
    result = scanWithRegex(projectPath);
  }

  const unusedSymbols = findUnusedSymbols(result.symbols, projectPath);

  const items: DeadCodeItem[] = [];

  for (const symbol of unusedSymbols) {
    if (excludeExports && symbol.isExported) continue;

    if (excludeTypes && (symbol.type === 'type' || symbol.type === 'struct')) continue;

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
      case 'type':
      case 'struct':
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

    const filePath = join(projectPath, symbol.file);
    let codeSnippet = '';
    try {
      const content = readFileSync(filePath, 'utf-8');
      const lines = content.split('\n');
      codeSnippet = lines.slice(symbol.startLine - 1, symbol.startLine + 2).join('\n');
    } catch {
      codeSnippet = '';
    }

    items.push({
      id: generateId(),
      type,
      name: symbol.name,
      file: symbol.file,
      startLine: symbol.startLine,
      endLine: symbol.endLine,
      lineCount: symbol.endLine - symbol.startLine + 1,
      confidence,
      confidenceReason,
      codeSnippet,
      referencedBy: [],
      references: [],
    });
  }

  return items;
}

export function isGoAvailable(): boolean {
  return checkGoAvailable().available;
}

export function isGoProject(projectPath: string): boolean {
  return existsSync(join(projectPath, 'go.mod'));
}
