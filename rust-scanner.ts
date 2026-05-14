import { execSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, relative, extname, basename, dirname } from 'node:path';
import { DeadCodeItem } from './js-ts-scanner.js';

interface RustSymbol {
  name: string;
  type: 'function' | 'variable' | 'struct' | 'enum' | 'trait' | 'type';
  file: string;
  startLine: number;
  endLine: number;
  isPublic: boolean;
  hasAttribute: boolean;
  attributes: string[];
}

interface RustScanResult {
  symbols: RustSymbol[];
  unusedSymbols: RustSymbol[];
  warnings: string[];
  errors: string[];
}

interface ScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
}

let idCounter = 3000;

function generateId(): string {
  return `DC-${String(++idCounter).padStart(3, '0')}`;
}

function checkRustAvailable(): { available: boolean; version?: string; cargoVersion?: string } {
  try {
    const rustcVersion = execSync('rustc --version', {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();

    const cargoVersion = execSync('cargo --version', {
      encoding: 'utf-8',
      timeout: 5000,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();

    return { available: true, version: rustcVersion, cargoVersion };
  } catch {
    return { available: false };
  }
}

function scanWithCargo(projectPath: string): RustScanResult {
  const symbols: RustSymbol[] = [];
  const unusedSymbols: RustSymbol[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  try {
    const checkResult = execSync('cargo check --message-format=json 2>&1', {
      cwd: projectPath,
      encoding: 'utf-8',
      timeout: 120000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const lines = checkResult.split('\n').filter(Boolean);

    for (const line of lines) {
      try {
        const message = JSON.parse(line);

        if (message.reason === 'compiler-message') {
          const msg = message.message;

          if (msg.level === 'warning') {
            const code = msg.code;

            if (code && (code.code === 'dead_code' || code.code === 'unused_variables')) {
              const spans = msg.spans || [];

              for (const span of spans) {
                if (span.file_name && span.line_start) {
                  const name = extractNameFromMessage(msg.message);
                  const type = code.code === 'dead_code' ? 'function' : 'variable';

                  unusedSymbols.push({
                    name: name || 'unknown',
                    type,
                    file: span.file_name,
                    startLine: span.line_start,
                    endLine: span.line_end || span.line_start,
                    isPublic: false,
                    hasAttribute: false,
                    attributes: [],
                  });
                }
              }
            }

            warnings.push(msg.message);
          }
        }
      } catch {
        // ignore parse errors
      }
    }
  } catch (error) {
    errors.push(`cargo check failed: ${error}`);
  }

  try {
    const treeResult = execSync('cargo expand --ugly 2>&1', {
      cwd: projectPath,
      encoding: 'utf-8',
      timeout: 60000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const fileSymbols = parseRustCode(treeResult, projectPath);
    symbols.push(...fileSymbols);
  } catch {
    // cargo expand might not be available, fall back to regex
    const fileSymbols = scanWithRegex(projectPath);
    symbols.push(...fileSymbols.symbols);
  }

  return { symbols, unusedSymbols, warnings, errors };
}

function extractNameFromMessage(message: string): string | null {
  const patterns = [
    /`(\w+)` is never used/,
    /unused variable: `(\w+)`/,
    /function `(\w+)` is never used/,
    /method `(\w+)` is never used/,
    /struct `(\w+)` is never constructed/,
    /enum `(\w+)` is never used/,
  ];

  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match) {
      return match[1];
    }
  }

  return null;
}

function parseRustCode(code: string, projectPath: string): RustSymbol[] {
  const symbols: RustSymbol[] = [];
  const lines = code.split('\n');

  const patterns = [
    { regex: /^(?:pub\s+)?(?:async\s+)?fn\s+(\w+)\s*[\(<]/, type: 'function' as const },
    { regex: /^(?:pub\s+)?struct\s+(\w+)\s*[\{;]/, type: 'struct' as const },
    { regex: /^(?:pub\s+)?enum\s+(\w+)\s*\{/, type: 'enum' as const },
    { regex: /^(?:pub\s+)?trait\s+(\w+)\s*[\{:]/, type: 'trait' as const },
    { regex: /^(?:pub\s+)?type\s+(\w+)\s*=/, type: 'type' as const },
    { regex: /^(?:pub\s+)?(?:let|const)\s+(?:mut\s+)?(\w+)\s*[:=]/, type: 'variable' as const },
  ];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    for (const pattern of patterns) {
      const match = line.match(pattern.regex);
      if (match) {
        const name = match[1];
        const isPublic = line.startsWith('pub');
        const hasAttribute = i > 0 && lines[i - 1]?.trim().startsWith('#[');

        symbols.push({
          name,
          type: pattern.type,
          file: '',
          startLine: i + 1,
          endLine: i + 1,
          isPublic,
          hasAttribute,
          attributes: hasAttribute ? [lines[i - 1]?.trim()] : [],
        });
        break;
      }
    }
  }

  return symbols;
}

function scanWithRegex(projectPath: string): RustScanResult {
  const symbols: RustSymbol[] = [];
  const errors: string[] = [];

  function walk(dir: string) {
    try {
      const entries = require('node:fs').readdirSync(dir);

      for (const entry of entries) {
        const fullPath = join(dir, entry);
        const relativePath = relative(projectPath, fullPath);

        const stat = statSync(fullPath);

        if (stat.isDirectory()) {
          if (!entry.startsWith('.') && entry !== 'target' && entry !== 'node_modules') {
            walk(fullPath);
          }
        } else if (stat.isFile() && extname(entry) === '.rs') {
          try {
            const content = readFileSync(fullPath, 'utf-8');
            const fileSymbols = parseRustFile(content, relativePath);
            symbols.push(...fileSymbols);
          } catch {
            errors.push(`Failed to read ${relativePath}`);
          }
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
    warnings: [],
    errors,
  };
}

function parseRustFile(content: string, relativePath: string): RustSymbol[] {
  const symbols: RustSymbol[] = [];
  const lines = content.split('\n');

  const patterns = [
    { regex: /^(?:pub\s+)?(?:pub\(crate\)\s+)?(?:async\s+)?fn\s+(\w+)\s*[\(<]/, type: 'function' as const },
    { regex: /^(?:pub\s+)?(?:pub\(crate\)\s+)?struct\s+(\w+)\s*[\{;]/, type: 'struct' as const },
    { regex: /^(?:pub\s+)?(?:pub\(crate\)\s+)?enum\s+(\w+)\s*\{/, type: 'enum' as const },
    { regex: /^(?:pub\s+)?(?:pub\(crate\)\s+)?trait\s+(\w+)\s*[\{:]/, type: 'trait' as const },
    { regex: /^(?:pub\s+)?(?:pub\(crate\)\s+)?type\s+(\w+)\s*=/, type: 'type' as const },
    { regex: /^(?:pub\s+)?(?:pub\(crate\)\s+)?(?:let|const)\s+(?:mut\s+)?(\w+)\s*[:=]/, type: 'variable' as const },
  ];

  // Track if we're inside a #[cfg(test)] block
  let inCfgTestBlock = false;
  let cfgTestBraceCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // Detect #[cfg(test)] block
    if (line.includes('#[cfg(test)]')) {
      inCfgTestBlock = true;
      cfgTestBraceCount = 0;
      continue;
    }

    if (inCfgTestBlock) {
      // Count braces to find the end of the cfg(test) block
      for (const char of line) {
        if (char === '{') cfgTestBraceCount++;
        if (char === '}') {
          cfgTestBraceCount--;
          if (cfgTestBraceCount <= 0) {
            inCfgTestBlock = false;
            break;
          }
        }
      }
      continue; // Skip symbols inside #[cfg(test)] blocks
    }

    // Check for #[allow(dead_code)] attribute
    let hasAllowDeadCode = false;
    const attributes: string[] = [];
    if (i > 0) {
      // Look back up to 5 lines for attributes
      for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
        const prevLine = lines[j]?.trim();
        if (prevLine?.startsWith('#[')) {
          attributes.push(prevLine);
          if (prevLine.includes('allow(dead_code)') || prevLine.includes('allow(unused)')) {
            hasAllowDeadCode = true;
          }
        } else if (prevLine && !prevLine.startsWith('#[') && prevLine !== '') {
          break; // Stop looking back if we hit non-attribute, non-empty line
        }
      }
    }

    for (const pattern of patterns) {
      const match = line.match(pattern.regex);
      if (match) {
        const name = match[1];
        const isPublic = line.includes('pub');
        const hasAttribute = attributes.length > 0;

        symbols.push({
          name,
          type: pattern.type,
          file: relativePath,
          startLine: i + 1,
          endLine: i + 1,
          isPublic,
          hasAttribute,
          attributes,
        });
        break;
      }
    }
  }

  return symbols;
}

function findUnusedSymbols(
  symbols: RustSymbol[],
  projectPath: string
): RustSymbol[] {
  const usedNames = new Set<string>();

  function walk(dir: string) {
    try {
      const entries = require('node:fs').readdirSync(dir);

      for (const entry of entries) {
        const fullPath = join(dir, entry);
        const stat = statSync(fullPath);

        if (stat.isDirectory()) {
          if (!entry.startsWith('.') && entry !== 'target' && entry !== 'node_modules') {
            walk(fullPath);
          }
        } else if (stat.isFile() && extname(entry) === '.rs') {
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

export function scanRust(config: ScannerConfig): DeadCodeItem[] {
  const { projectPath, excludePaths, excludeExports, excludeTypes } = config;

  const rust = checkRustAvailable();

  if (!rust.available) {
    return [];
  }

  let result: RustScanResult;

  const hasCargoToml = existsSync(join(projectPath, 'Cargo.toml'));

  if (hasCargoToml) {
    result = scanWithCargo(projectPath);
  } else {
    result = scanWithRegex(projectPath);
    result.unusedSymbols = findUnusedSymbols(result.symbols, projectPath);
  }

  const items: DeadCodeItem[] = [];

  for (const symbol of result.unusedSymbols) {
    // Skip symbols with #[allow(dead_code)] - they are intentionally allowed
    if (symbol.attributes.some(attr => attr.includes('allow(dead_code)') || attr.includes('allow(unused)'))) {
      continue;
    }

    if (excludeExports && symbol.isPublic) continue;

    if (excludeTypes && ['struct', 'enum', 'trait', 'type'].includes(symbol.type)) continue;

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
      case 'struct':
      case 'enum':
      case 'trait':
      case 'type':
        type = 'unused_variable';
        break;
      default:
        type = 'unused_variable';
    }

    if (symbol.hasAttribute) {
      confidence = 'medium';
      confidenceReason = 'has_attributes';
    } else if (symbol.isPublic) {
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

export function isRustAvailable(): boolean {
  return checkRustAvailable().available;
}

export function isRustProject(projectPath: string): boolean {
  return existsSync(join(projectPath, 'Cargo.toml'));
}
