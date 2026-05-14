import { execSync, spawn } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, relative, extname, basename } from 'node:path';
import { DeadCodeItem } from './js-ts-scanner.js';

interface PythonSymbol {
  name: string;
  type: 'function' | 'class' | 'variable';
  file: string;
  startLine: number;
  endLine: number;
  isExported: boolean;
  hasDecorator: boolean;
  decorators: string[];
}

interface PythonScanResult {
  symbols: PythonSymbol[];
  imports: Map<string, string[]>;
  errors: string[];
}

interface ScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
}

let idCounter = 1000;

function generateId(): string {
  return `DC-${String(++idCounter).padStart(3, '0')}`;
}

function checkPythonAvailable(): { available: boolean; command: string; version?: string } {
  const commands = ['python3', 'python'];

  for (const cmd of commands) {
    try {
      const version = execSync(`${cmd} --version`, {
        encoding: 'utf-8',
        timeout: 5000,
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();

      if (version.includes('Python 3')) {
        return { available: true, command: cmd, version };
      }
    } catch {
      continue;
    }
  }

  return { available: false, command: 'python3' };
}

function createPythonScript(): string {
  return `
import ast
import json
import sys
import os

def analyze_file(filepath):
    try:
        with open(filepath, 'r', encoding='utf-8') as f:
            source = f.read()
        
        tree = ast.parse(source, filename=filepath)
        
        symbols = []
        imports = []
        
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) or isinstance(node, ast.AsyncFunctionDef):
                decorators = []
                for dec in node.decorator_list:
                    if isinstance(dec, ast.Name):
                        decorators.append(dec.id)
                    elif isinstance(dec, ast.Attribute):
                        decorators.append(ast.dump(dec))
                
                symbols.append({
                    'name': node.name,
                    'type': 'function',
                    'startLine': node.lineno,
                    'endLine': node.end_lineno or node.lineno,
                    'isExported': node.name.startswith('__') and node.name.endswith('__'),
                    'hasDecorator': len(decorators) > 0,
                    'decorators': decorators
                })
            
            elif isinstance(node, ast.ClassDef):
                decorators = []
                for dec in node.decorator_list:
                    if isinstance(dec, ast.Name):
                        decorators.append(dec.id)
                    elif isinstance(dec, ast.Attribute):
                        decorators.append(ast.dump(dec))
                
                symbols.append({
                    'name': node.name,
                    'type': 'class',
                    'startLine': node.lineno,
                    'endLine': node.end_lineno or node.lineno,
                    'isExported': False,
                    'hasDecorator': len(decorators) > 0,
                    'decorators': decorators
                })
            
            elif isinstance(node, ast.Assign):
                for target in node.targets:
                    if isinstance(target, ast.Name):
                        symbols.append({
                            'name': target.id,
                            'type': 'variable',
                            'startLine': node.lineno,
                            'endLine': node.end_lineno or node.lineno,
                            'isExported': False,
                            'hasDecorator': False,
                            'decorators': []
                        })
            
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    imports.append(alias.name if alias.asname is None else alias.asname)
            
            elif isinstance(node, ast.ImportFrom):
                for alias in node.names:
                    imports.append(alias.name if alias.asname is None else alias.asname)
        
        # Collect __all__ exports
        all_exports = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign):
                for target in node.targets:
                    if isinstance(target, ast.Name) and target.id == '__all__':
                        if isinstance(node.value, (ast.List, ast.Tuple)):
                            for elt in node.value.elts:
                                if isinstance(elt, ast.Constant) and isinstance(elt.value, str):
                                    all_exports.append(elt.value)
                                elif isinstance(elt, ast.Str):
                                    all_exports.append(elt.s)

        return {
            'file': filepath,
            'symbols': symbols,
            'imports': imports,
            'allExports': all_exports,
            'error': None
        }
    
    except Exception as e:
        return {
            'file': filepath,
            'symbols': [],
            'imports': [],
            'error': str(e)
        }

def find_unused_symbols(files_data):
    all_symbols = {}
    all_imports = {}
    used_names = set()
    all_exports = set()

    for file_data in files_data:
        filepath = file_data['file']
        all_symbols[filepath] = file_data['symbols']
        all_imports[filepath] = file_data['imports']
        for imp in file_data['imports']:
            used_names.add(imp)
        # Collect __all__ exports
        for exp in file_data.get('allExports', []):
            all_exports.add(exp)
            used_names.add(exp)

    for file_data in files_data:
        filepath = file_data['file']
        with open(filepath, 'r', encoding='utf-8') as f:
            source = f.read()

        for symbol in file_data['symbols']:
            name = symbol['name']
            if name in source.replace(f'def {name}', '').replace(f'class {name}', ''):
                used_names.add(name)

    unused = []
    for filepath, symbols in all_symbols.items():
        for symbol in symbols:
            if symbol['name'] not in used_names:
                unused.append({
                    'file': filepath,
                    'name': symbol['name'],
                    'type': symbol['type'],
                    'startLine': symbol['startLine'],
                    'endLine': symbol['endLine'],
                    'hasDecorator': symbol['hasDecorator'],
                    'decorators': symbol['decorators'],
                    'isExported': symbol['isExported']
                })

    return unused

if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(json.dumps({'error': 'No files provided'}))
        sys.exit(1)
    
    files = sys.argv[1:]
    files_data = []
    
    for filepath in files:
        if os.path.exists(filepath):
            result = analyze_file(filepath)
            files_data.append(result)
    
    unused = find_unused_symbols(files_data)
    
    output = {
        'files': files_data,
        'unused': unused,
        'errors': [f['error'] for f in files_data if f['error']]
    }
    
    print(json.dumps(output))
`;
}

function scanWithPython(
  pythonCommand: string,
  files: string[],
  projectPath: string
): PythonScanResult {
  const script = createPythonScript();
  const scriptPath = join(projectPath, '.temp_scan.py');

  try {
    require('node:fs').writeFileSync(scriptPath, script, 'utf-8');

    const result = execSync(`${pythonCommand} ${scriptPath} ${files.join(' ')}`, {
      encoding: 'utf-8',
      timeout: 60000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const data = JSON.parse(result);

    const symbols: PythonSymbol[] = [];
    const imports = new Map<string, string[]>();

    for (const fileData of data.files) {
      const relativePath = relative(projectPath, fileData.file);

      for (const symbol of fileData.symbols) {
        symbols.push({
          name: symbol.name,
          type: symbol.type,
          file: relativePath,
          startLine: symbol.startLine,
          endLine: symbol.endLine,
          isExported: symbol.isExported,
          hasDecorator: symbol.hasDecorator,
          decorators: symbol.decorators,
        });
      }

      imports.set(relativePath, fileData.imports);
    }

    return {
      symbols,
      imports,
      errors: data.errors,
    };
  } catch (error) {
    return {
      symbols: [],
      imports: new Map(),
      errors: [`Python scan failed: ${error}`],
    };
  } finally {
    try {
      require('node:fs').unlinkSync(scriptPath);
    } catch {
      // ignore cleanup errors
    }
  }
}

function scanWithRegex(
  files: string[],
  projectPath: string
): PythonScanResult {
  const symbols: PythonSymbol[] = [];
  const imports = new Map<string, string[]>();
  const errors: string[] = [];

  const functionPattern = /^(?:async\s+)?def\s+(\w+)\s*\(/;
  const classPattern = /^class\s+(\w+)\s*[\(:]/;
  const variablePattern = /^(\w+)\s*=/;
  const importPattern = /^import\s+(\w+)/;
  const fromImportPattern = /^from\s+\S+\s+import\s+(\w+)/;
  const decoratorPattern = /^@(\w+)/;

  for (const file of files) {
    try {
      const content = readFileSync(file, 'utf-8');
      const lines = content.split('\n');
      const relativePath = relative(projectPath, file);

      const fileImports: string[] = [];
      let currentDecorators: string[] = [];

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();

        const decoratorMatch = line.match(decoratorPattern);
        if (decoratorMatch) {
          currentDecorators.push(decoratorMatch[1]);
          continue;
        }

        const funcMatch = line.match(functionPattern);
        if (funcMatch) {
          symbols.push({
            name: funcMatch[1],
            type: 'function',
            file: relativePath,
            startLine: i + 1,
            endLine: i + 1,
            isExported: funcMatch[1].startsWith('__') && funcMatch[1].endsWith('__'),
            hasDecorator: currentDecorators.length > 0,
            decorators: [...currentDecorators],
          });
          currentDecorators = [];
          continue;
        }

        const classMatch = line.match(classPattern);
        if (classMatch) {
          symbols.push({
            name: classMatch[1],
            type: 'class',
            file: relativePath,
            startLine: i + 1,
            endLine: i + 1,
            isExported: false,
            hasDecorator: currentDecorators.length > 0,
            decorators: [...currentDecorators],
          });
          currentDecorators = [];
          continue;
        }

        if (!line.startsWith('#') && !line.startsWith('def ') && !line.startsWith('class ')) {
          const varMatch = line.match(variablePattern);
          if (varMatch && !['if', 'else', 'elif', 'for', 'while', 'with', 'try', 'except', 'finally'].includes(varMatch[1])) {
            symbols.push({
              name: varMatch[1],
              type: 'variable',
              file: relativePath,
              startLine: i + 1,
              endLine: i + 1,
              isExported: false,
              hasDecorator: false,
              decorators: [],
            });
          }
        }

        const importMatch = line.match(importPattern);
        if (importMatch) {
          fileImports.push(importMatch[1]);
        }

        const fromImportMatch = line.match(fromImportPattern);
        if (fromImportMatch) {
          fileImports.push(fromImportMatch[1]);
        }

        if (!line.startsWith('@')) {
          currentDecorators = [];
        }
      }

      imports.set(relativePath, fileImports);
    } catch (error) {
      errors.push(`Failed to scan ${file}: ${error}`);
    }
  }

  return { symbols, imports, errors };
}

export function scanPython(config: ScannerConfig): DeadCodeItem[] {
  const { projectPath, excludePaths, excludeExports, excludeTypes } = config;

  const python = checkPythonAvailable();
  const files = getSourceFiles(projectPath, excludePaths);

  if (files.length === 0) {
    return [];
  }

  let result: PythonScanResult;

  if (python.available) {
    result = scanWithPython(python.command, files, projectPath);
  } else {
    result = scanWithRegex(files, projectPath);
  }

  const items: DeadCodeItem[] = [];
  const usedNames = new Set<string>();

  // Collect all imports as used names
  for (const [, fileImports] of result.imports) {
    for (const imp of fileImports) {
      usedNames.add(imp);
    }
  }

  // Collect __all__ exports from __init__.py files
  const allExports = collectAllExports(projectPath, files);
  for (const name of allExports) {
    usedNames.add(name);
  }

  // Check cross-file references for __init__.py modules
  const initPyModules = collectInitPyModules(projectPath, files);

  for (const symbol of result.symbols) {
    // Skip if the symbol is referenced by imports
    if (usedNames.has(symbol.name)) continue;

    // Skip if the symbol is in __init__.py and its module is imported elsewhere
    if (symbol.file.endsWith('__init__.py')) {
      const moduleName = symbol.file.replace(/__init__\.py$/, '').replace(/\/$/, '').replace(/\\/g, '/');
      if (initPyModules.has(moduleName)) {
        // Check if any other file imports from this module
        const isModuleUsed = checkModuleUsage(result.imports, moduleName, symbol.name);
        if (isModuleUsed) continue;
      }
    }

    if (excludeExports && symbol.isExported) continue;

    let type: DeadCodeItem['type'];
    let confidence: 'high' | 'medium';
    let confidenceReason: string | undefined;

    switch (symbol.type) {
      case 'function':
        type = 'unused_function';
        break;
      case 'class':
        type = 'unused_variable';
        break;
      case 'variable':
        type = 'unused_variable';
        break;
      default:
        type = 'unused_variable';
    }

    if (symbol.hasDecorator) {
      confidence = 'medium';
      confidenceReason = 'decorator_registration';
    } else if (symbol.isExported) {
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

function collectAllExports(projectPath: string, files: string[]): Set<string> {
  const allExports = new Set<string>();

  for (const file of files) {
    if (!file.endsWith('__init__.py')) continue;

    try {
      const content = readFileSync(file, 'utf-8');
      // Match __all__ = ['name1', 'name2', ...] or __all__ = ("name1", "name2", ...)
      const allMatch = content.match(/__all__\s*=\s*[\[\(]([\s\S]*?)[\]\)]/);
      if (allMatch) {
        const names = allMatch[1].match(/['"](\w+)['"]/g);
        if (names) {
          for (const name of names) {
            allExports.add(name.replace(/['"]/g, ''));
          }
        }
      }
    } catch {
      // ignore read errors
    }
  }

  return allExports;
}

function collectInitPyModules(projectPath: string, files: string[]): Map<string, string> {
  const modules = new Map<string, string>();

  for (const file of files) {
    if (file.endsWith('__init__.py')) {
      const relativePath = relative(projectPath, file);
      const moduleName = relativePath.replace(/__init__\.py$/, '').replace(/\/$/, '').replace(/\\/g, '/');
      if (moduleName) {
        modules.set(moduleName, file);
      }
    }
  }

  return modules;
}

function checkModuleUsage(imports: Map<string, string[]>, moduleName: string, symbolName: string): boolean {
  for (const [, fileImports] of imports) {
    for (const imp of fileImports) {
      // Check if the import references this module or symbol
      if (imp.includes(moduleName) || imp === symbolName) {
        return true;
      }
    }
  }
  return false;
}

function getSourceFiles(projectPath: string, excludePaths: string[]): string[] {
  const files: string[] = [];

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
        } else if (stat.isFile() && extname(entry) === '.py') {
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

export function isPythonAvailable(): boolean {
  return checkPythonAvailable().available;
}
