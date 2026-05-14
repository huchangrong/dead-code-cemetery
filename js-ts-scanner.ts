import * as ts from 'typescript';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, relative, dirname, basename, extname } from 'node:path';
import { SupportedLanguage } from './language-detector.js';

export interface DeadCodeItem {
  id: string;
  type: 'unused_function' | 'unused_variable' | 'unused_file' | 'deprecated_config' | 'dead_branch';
  name: string;
  file: string;
  startLine: number;
  endLine: number;
  lineCount: number;
  confidence: 'high' | 'medium';
  confidenceReason?: string;
  codeSnippet: string;
  referencedBy: string[];
  references: string[];
}

interface SymbolInfo {
  name: string;
  kind: 'function' | 'variable' | 'class' | 'interface' | 'type' | 'enum';
  declaration: ts.Declaration;
  sourceFile: ts.SourceFile;
  startLine: number;
  endLine: number;
  isExported: boolean;
  isUsed: boolean;
  isDtsDeclaration: boolean;
  references: string[];
}

interface ScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  entryFiles?: string[];
}

let idCounter = 0;

function generateId(): string {
  return `DC-${String(++idCounter).padStart(3, '0')}`;
}

function getLinePosition(sourceFile: ts.SourceFile, pos: number): number {
  return sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
}

function getCodeSnippet(sourceFile: ts.SourceFile, startLine: number, maxLines: number = 3): string {
  const lines = sourceFile.text.split('\n');
  const snippetLines = lines.slice(startLine - 1, startLine - 1 + maxLines);
  return snippetLines.join('\n');
}

function createProgram(projectPath: string, files: string[]): ts.Program {
  const configPath = join(projectPath, 'tsconfig.json');

  let compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    esModuleInterop: true,
    skipLibCheck: true,
    allowJs: true,
    checkJs: false,
    noEmit: true,
  };

  if (existsSync(configPath)) {
    const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
    if (!configFile.error) {
      const parsedConfig = ts.parseJsonConfigFileContent(
        configFile.config,
        ts.sys,
        projectPath
      );
      compilerOptions = parsedConfig.options;
    }
  }

  return ts.createProgram(files, compilerOptions);
}

function collectSymbols(program: ts.Program, excludeTypes: boolean): Map<string, SymbolInfo[]> {
  const symbols = new Map<string, SymbolInfo[]>();

  for (const sourceFile of program.getSourceFiles()) {
    // Process both regular files and .d.ts declaration files
    const isDts = sourceFile.isDeclarationFile || sourceFile.fileName.endsWith('.d.ts');

    const filePath = sourceFile.fileName;

    function visit(node: ts.Node) {
      if (ts.isFunctionDeclaration(node) && node.name) {
        const name = node.name.text;
        const startLine = getLinePosition(sourceFile, node.getStart());
        const endLine = getLinePosition(sourceFile, node.getEnd());
        const isExported = hasExportModifier(node);

        addSymbol(symbols, name, {
          name,
          kind: 'function',
          declaration: node,
          sourceFile,
          startLine,
          endLine,
          isExported,
          isUsed: false,
          isDtsDeclaration: isDts,
          references: [],
        });
      }

      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const name = node.name.text;
        const startLine = getLinePosition(sourceFile, node.getStart());
        const endLine = getLinePosition(sourceFile, node.getEnd());
        const isExported = isVariableExported(node);

        addSymbol(symbols, name, {
          name,
          kind: 'variable',
          declaration: node,
          sourceFile,
          startLine,
          endLine,
          isExported,
          isUsed: false,
          isDtsDeclaration: isDts,
          references: [],
        });
      }

      if (ts.isClassDeclaration(node) && node.name) {
        const name = node.name.text;
        const startLine = getLinePosition(sourceFile, node.getStart());
        const endLine = getLinePosition(sourceFile, node.getEnd());
        const isExported = hasExportModifier(node);

        addSymbol(symbols, name, {
          name,
          kind: 'class',
          declaration: node,
          sourceFile,
          startLine,
          endLine,
          isExported,
          isUsed: false,
          isDtsDeclaration: isDts,
          references: [],
        });
      }

      if (!excludeTypes) {
        if (ts.isInterfaceDeclaration(node)) {
          const name = node.name.text;
          const startLine = getLinePosition(sourceFile, node.getStart());
          const endLine = getLinePosition(sourceFile, node.getEnd());
          const isExported = hasExportModifier(node);

          addSymbol(symbols, name, {
            name,
            kind: 'interface',
            declaration: node,
            sourceFile,
            startLine,
            endLine,
            isExported,
            isUsed: false,
            isDtsDeclaration: isDts,
            references: [],
          });
        }

        if (ts.isTypeAliasDeclaration(node)) {
          const name = node.name.text;
          const startLine = getLinePosition(sourceFile, node.getStart());
          const endLine = getLinePosition(sourceFile, node.getEnd());
          const isExported = hasExportModifier(node);

          addSymbol(symbols, name, {
            name,
            kind: 'type',
            declaration: node,
            sourceFile,
            startLine,
            endLine,
            isExported,
            isUsed: false,
            isDtsDeclaration: isDts,
            references: [],
          });
        }

        if (ts.isEnumDeclaration(node)) {
          const name = node.name.text;
          const startLine = getLinePosition(sourceFile, node.getStart());
          const endLine = getLinePosition(sourceFile, node.getEnd());
          const isExported = hasExportModifier(node);

          addSymbol(symbols, name, {
            name,
            kind: 'enum',
            declaration: node,
            sourceFile,
            startLine,
            endLine,
            isExported,
            isUsed: false,
            isDtsDeclaration: isDts,
            references: [],
          });
        }
      }

      ts.forEachChild(node, visit);
    }

    visit(sourceFile);
  }

  return symbols;
}

function addSymbol(map: Map<string, SymbolInfo[]>, name: string, symbol: SymbolInfo): void {
  const existing = map.get(name) || [];
  existing.push(symbol);
  map.set(name, existing);
}

function hasExportModifier(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  if (!modifiers) return false;
  return modifiers.some(
    (mod) => mod.kind === ts.SyntaxKind.ExportKeyword
  );
}

function isVariableExported(node: ts.VariableDeclaration): boolean {
  const parent = node.parent;
  if (ts.isVariableDeclarationList(parent)) {
    const grandParent = parent.parent;
    if (ts.isVariableStatement(grandParent)) {
      return hasExportModifier(grandParent);
    }
  }
  return false;
}

function findReferences(program: ts.Program, symbols: Map<string, SymbolInfo[]>): void {
  const checker = program.getTypeChecker();

  for (const sourceFile of program.getSourceFiles()) {
    if (sourceFile.isDeclarationFile) continue;

    function visit(node: ts.Node) {
      if (ts.isIdentifier(node)) {
        const name = node.text;
        const symbolList = symbols.get(name);

        if (symbolList) {
          const declaration = ts.findAncestor(node, (n) => {
            return symbolList.some((s) => s.declaration === n);
          });

          if (!declaration) {
            for (const symbol of symbolList) {
              symbol.isUsed = true;
              symbol.references.push(sourceFile.fileName);
            }
          }
        }
      }

      if (ts.isPropertyAccessExpression(node)) {
        if (ts.isIdentifier(node.name)) {
          const name = node.name.text;
          const symbolList = symbols.get(name);

          if (symbolList) {
            for (const symbol of symbolList) {
              symbol.isUsed = true;
              symbol.references.push(sourceFile.fileName);
            }
          }
        }
      }

      ts.forEachChild(node, visit);
    }

    visit(sourceFile);
  }
}

function isReExport(node: ts.Node): boolean {
  if (ts.isExportDeclaration(node)) {
    return true;
  }

  if (ts.isVariableStatement(node)) {
    if (node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      const decl = node.declarationList.declarations[0];
      if (decl && ts.isIdentifier(decl.name)) {
        return false;
      }
    }
  }

  return false;
}

function detectDeadBranches(sourceFile: ts.SourceFile): DeadCodeItem[] {
  const items: DeadCodeItem[] = [];

  function visit(node: ts.Node) {
    if (ts.isIfStatement(node)) {
      const condition = node.expression;
      const conditionText = condition.getText(sourceFile);

      if (isAlwaysFalse(condition, sourceFile)) {
        const startLine = getLinePosition(sourceFile, node.getStart());
        const endLine = getLinePosition(sourceFile, node.getEnd());

        items.push({
          id: generateId(),
          type: 'dead_branch',
          name: conditionText.slice(0, 50),
          file: sourceFile.fileName,
          startLine,
          endLine,
          lineCount: endLine - startLine + 1,
          confidence: 'high',
          codeSnippet: getCodeSnippet(sourceFile, startLine),
          referencedBy: [],
          references: [],
        });
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return items;
}

function isAlwaysFalse(expression: ts.Expression, sourceFile: ts.SourceFile): boolean {
  if (expression.kind === ts.SyntaxKind.FalseKeyword) return true;
  if (expression.kind === ts.SyntaxKind.NullKeyword) return true;

  if (ts.isPrefixUnaryExpression(expression)) {
    if (expression.operator === ts.SyntaxKind.ExclamationToken) {
      if (isAlwaysTrue(expression.operand, sourceFile)) return true;
    }
  }

  if (expression.kind === ts.SyntaxKind.NumericLiteral) {
    const numericLiteral = expression as ts.NumericLiteral;
    if (numericLiteral.getText(sourceFile) === '0') return true;
  }

  if (expression.kind === ts.SyntaxKind.StringLiteral) {
    const stringLiteral = expression as ts.StringLiteral;
    if (stringLiteral.getText(sourceFile) === "''" || stringLiteral.getText(sourceFile) === '""') return true;
  }

  if (expression.kind === ts.SyntaxKind.UndefinedKeyword) return true;

  return false;
}

function isAlwaysTrue(expression: ts.Expression, sourceFile: ts.SourceFile): boolean {
  if (expression.kind === ts.SyntaxKind.TrueKeyword) return true;

  if (ts.isPrefixUnaryExpression(expression)) {
    if (expression.operator === ts.SyntaxKind.ExclamationToken) {
      if (isAlwaysFalse(expression.operand, sourceFile)) return true;
    }
  }

  if (expression.kind === ts.SyntaxKind.NumericLiteral) {
    const numericLiteral = expression as ts.NumericLiteral;
    if (numericLiteral.getText(sourceFile) !== '0') return true;
  }

  if (expression.kind === ts.SyntaxKind.StringLiteral) {
    const stringLiteral = expression as ts.StringLiteral;
    const text = stringLiteral.getText(sourceFile);
    if (text !== "''" && text !== '""') return true;
  }

  return false;
}

export function scanJavaScriptTypeScript(
  config: ScannerConfig
): DeadCodeItem[] {
  const { projectPath, excludePaths, excludeExports, excludeTypes, entryFiles = [] } = config;

  const files = getSourceFiles(projectPath, excludePaths);

  if (files.length === 0) {
    return [];
  }

  let program: ts.Program;
  try {
    program = createProgram(projectPath, files);
  } catch {
    return [];
  }

  let symbols: Map<string, SymbolInfo[]>;
  try {
    symbols = collectSymbols(program, excludeTypes);
    findReferences(program, symbols);
  } catch {
    return [];
  }

  const items: DeadCodeItem[] = [];

  // Track which files have imported symbols (for unused file detection)
  const filesWithImports = new Set<string>();
  for (const [, symbolList] of symbols) {
    for (const symbol of symbolList) {
      if (symbol.isUsed) {
        for (const ref of symbol.references) {
          filesWithImports.add(ref);
        }
      }
    }
  }

  for (const [, symbolList] of symbols) {
    for (const symbol of symbolList) {
      if (symbol.isUsed) continue;

      if (excludeExports && symbol.isExported) continue;

      const relativePath = relative(projectPath, symbol.sourceFile.fileName);

      // Skip entry files
      const absolutePath = symbol.sourceFile.fileName;
      if (entryFiles.includes(absolutePath) || entryFiles.includes(relativePath)) {
        continue;
      }

      let type: DeadCodeItem['type'];
      let confidence: 'high' | 'medium';
      let confidenceReason: string | undefined;

      switch (symbol.kind) {
        case 'function':
          type = 'unused_function';
          break;
        case 'variable':
          type = 'unused_variable';
          break;
        case 'class':
        case 'interface':
        case 'type':
        case 'enum':
          type = 'unused_variable';
          break;
        default:
          type = 'unused_variable';
      }

      // Handle .d.ts declaration files
      if (symbol.isDtsDeclaration) {
        // Unused type declarations in .d.ts files
        if (symbol.kind === 'interface' || symbol.kind === 'type') {
          type = 'unused_variable';
          if (symbol.isExported) {
            confidence = 'medium';
            confidenceReason = 'exported_unused';
          } else {
            confidence = 'high';
          }
        } else {
          // Other symbols in .d.ts
          if (symbol.isExported) {
            confidence = 'medium';
            confidenceReason = 'exported_unused';
          } else {
            confidence = 'high';
          }
        }
      } else if (symbol.isExported) {
        confidence = 'medium';
        confidenceReason = 'exported_unused';
      } else {
        confidence = 'high';
      }

      items.push({
        id: generateId(),
        type,
        name: symbol.name,
        file: relativePath,
        startLine: symbol.startLine,
        endLine: symbol.endLine,
        lineCount: symbol.endLine - symbol.startLine + 1,
        confidence,
        confidenceReason,
        codeSnippet: getCodeSnippet(symbol.sourceFile, symbol.startLine),
        referencedBy: [],
        references: symbol.references,
      });
    }
  }

  // Detect unused files
  const unusedFiles = detectUnusedFiles(projectPath, files, entryFiles, filesWithImports, symbols);
  items.push(...unusedFiles);

  // Detect dead branches
  for (const sourceFile of program.getSourceFiles()) {
    if (sourceFile.isDeclarationFile) continue;

    const deadBranches = detectDeadBranches(sourceFile);
    items.push(...deadBranches);
  }

  return items;
}

function detectUnusedFiles(
  projectPath: string,
  allFiles: string[],
  entryFiles: string[],
  filesWithImports: Set<string>,
  symbols: Map<string, SymbolInfo[]>
): DeadCodeItem[] {
  const items: DeadCodeItem[] = [];

  // Build a set of files that export symbols used by other files
  const filesWithUsedExports = new Set<string>();
  for (const [, symbolList] of symbols) {
    for (const symbol of symbolList) {
      if (symbol.isUsed && symbol.isExported) {
        filesWithUsedExports.add(symbol.sourceFile.fileName);
      }
    }
  }

  // Build a map of file imports (which files import which other files)
  const importedFiles = new Set<string>();
  for (const sourceFile of allFiles) {
    try {
      const content = readFileSync(sourceFile, 'utf-8');
      const importRegex = /(?:import|from)\s+['"]([^'"]+)['"]/g;
      let match;
      while ((match = importRegex.exec(content)) !== null) {
        const importPath = match[1];
        // Resolve relative imports
        if (importPath.startsWith('.')) {
          const dir = dirname(sourceFile);
          const resolved = join(dir, importPath);
          // Try common extensions
          for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']) {
            const withExt = resolved + ext;
            if (existsSync(withExt)) {
              importedFiles.add(withExt);
            }
          }
          // Try index files
          for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
            const indexFile = join(resolved, `index${ext}`);
            if (existsSync(indexFile)) {
              importedFiles.add(indexFile);
            }
          }
        }
      }
    } catch {
      // ignore read errors
    }
  }

  for (const file of allFiles) {
    const relativePath = relative(projectPath, file);

    // Skip entry files
    if (entryFiles.includes(file) || entryFiles.includes(relativePath)) {
      continue;
    }

    // Skip files that are imported by other files
    if (importedFiles.has(file)) {
      continue;
    }

    // Skip files that have used exports
    if (filesWithUsedExports.has(file)) {
      continue;
    }

    // Skip .d.ts files (they are declarations, not standalone files)
    if (file.endsWith('.d.ts')) {
      continue;
    }

    // Check if the file exports anything that's used
    const fileSymbols = symbols.get(basename(file, extname(file))) || [];
    const hasUsedExports = fileSymbols.some(s => s.isUsed && s.isExported);
    if (hasUsedExports) {
      continue;
    }

    // This file appears to be unused
    try {
      const content = readFileSync(file, 'utf-8');
      const lines = content.split('\n');

      items.push({
        id: generateId(),
        type: 'unused_file',
        name: relativePath,
        file: relativePath,
        startLine: 1,
        endLine: lines.length,
        lineCount: lines.length,
        confidence: 'medium',
        confidenceReason: 'unused_file',
        codeSnippet: lines.slice(0, 3).join('\n'),
        referencedBy: [],
        references: [],
      });
    } catch {
      // ignore read errors
    }
  }

  return items;
}

function getSourceFiles(projectPath: string, excludePaths: string[]): string[] {
  const files: string[] = [];
  const extensions = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);

  function walk(dir: string) {
    const entries = readdirSync(dir);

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
        // Include .d.ts files and regular source files
        if (extensions.has(ext) || entry.endsWith('.d.ts')) {
          files.push(fullPath);
        }
      }
    }
  }

  walk(projectPath);
  return files;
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


