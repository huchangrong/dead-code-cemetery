import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname, basename, extname } from 'node:path';
import type { DeadCodeItem } from './js-ts-scanner.js';
import type { SupportedLanguage } from './language-detector.js';

// =============================================================================
// 8.1 --cross-package parameter parsing
// =============================================================================

export interface CrossPackageConfig {
  enabled: boolean;
  projectPath: string;
  packages: string[];
}

export function parseCrossPackageArgs(args: string[]): CrossPackageConfig {
  const enabled = args.includes('--cross-package');
  let projectPath = '';
  const packages: string[] = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--cross-package') {
      // Next arg(s) may be project path and/or package list
      // Format: --cross-package <projectPath> [pkg1,pkg2,...]
      // Or just --cross-package (use first positional arg as projectPath)
      const next = args[i + 1];
      if (next && !next.startsWith('--')) {
        projectPath = next;
        i++;
        // Check if there's a comma-separated package list after projectPath
        const maybeList = args[i + 1];
        if (maybeList && !maybeList.startsWith('--')) {
          packages.push(...maybeList.split(',').map((p) => p.trim()).filter(Boolean));
          i++;
        }
      }
      break;
    }
  }

  // If no explicit projectPath from --cross-package, try the first positional arg
  if (!projectPath) {
    for (const arg of args) {
      if (!arg.startsWith('--')) {
        projectPath = arg;
        break;
      }
    }
  }

  return { enabled, projectPath, packages };
}

// =============================================================================
// 8.2 Global symbol export table construction
// =============================================================================

export interface GlobalSymbolEntry {
  name: string;
  packageName: string;
  packagePath: string;
  exportPath: string;
  type: 'function' | 'variable' | 'class' | 'type';
}

interface PackageJsonExports {
  '.'?: string | { import?: string; require?: string; default?: string; types?: string };
  [key: string]: string | { import?: string; require?: string; default?: string; types?: string } | undefined;
}

interface PackageJson {
  name?: string;
  main?: string;
  module?: string;
  exports?: PackageJsonExports | string;
  workspaces?: string[] | { packages: string[] };
}

// Regex patterns for extracting exported symbols from source files
const EXPORT_FUNCTION_RE = /export\s+(?:async\s+)?function\s+(\w+)/g;
const EXPORT_CLASS_RE = /export\s+class\s+(\w+)/g;
const EXPORT_VARIABLE_RE = /export\s+(?:const|let|var)\s+(\w+)/g;
const EXPORT_TYPE_RE = /export\s+type\s+(\w+)/g;
const EXPORT_INTERFACE_RE = /export\s+interface\s+(\w+)/g;
const EXPORT_DEFAULT_FUNCTION_RE = /export\s+default\s+(?:async\s+)?function\s+(\w+)/g;
const EXPORT_DEFAULT_CLASS_RE = /export\s+default\s+class\s+(\w+)/g;
const NAMED_EXPORT_RE = /export\s*\{([^}]+)\}/g;

function resolveExportPath(
  packagePath: string,
  pkg: PackageJson
): string[] {
  const candidates: string[] = [];

  // Check exports field first (modern Node.js)
  if (pkg.exports && typeof pkg.exports === 'object') {
    const dotExport = pkg.exports['.'];
    if (dotExport) {
      if (typeof dotExport === 'string') {
        candidates.push(dotExport);
      } else {
        if (dotExport.import) candidates.push(dotExport.import);
        if (dotExport.require) candidates.push(dotExport.require);
        if (dotExport.default) candidates.push(dotExport.default);
      }
    }
    // Also collect sub-path exports
    for (const [key, value] of Object.entries(pkg.exports)) {
      if (key === '.') continue;
      if (typeof value === 'string') {
        candidates.push(value);
      } else if (value && typeof value === 'object') {
        if (value.import) candidates.push(value.import);
        if (value.default) candidates.push(value.default);
      }
    }
  }

  // Fallback to module / main fields
  if (pkg.module) candidates.push(pkg.module);
  if (pkg.main) candidates.push(pkg.main);

  // Ultimate fallback
  candidates.push('index.ts', 'index.js', 'src/index.ts', 'src/index.js');

  // Resolve and filter to existing files
  const resolved: string[] = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    // Remove leading ./ or /
    const normalized = candidate.replace(/^\.\//, '').replace(/^\//, '');
    const fullPath = resolve(packagePath, normalized);

    if (seen.has(fullPath)) continue;
    seen.add(fullPath);

    // Try exact path
    if (existsSync(fullPath) && statSync(fullPath).isFile()) {
      resolved.push(fullPath);
      continue;
    }

    // Try with extensions
    for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']) {
      const withExt = fullPath + ext;
      if (existsSync(withExt) && statSync(withExt).isFile()) {
        resolved.push(withExt);
        break;
      }
    }

    // Try index files in directory
    if (existsSync(fullPath) && statSync(fullPath).isDirectory()) {
      for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
        const indexFile = join(fullPath, `index${ext}`);
        if (existsSync(indexFile) && statSync(indexFile).isFile()) {
          resolved.push(indexFile);
          break;
        }
      }
    }
  }

  return resolved;
}

function collectExportedSymbolsFromFile(filePath: string): {
  name: string;
  type: 'function' | 'variable' | 'class' | 'type';
}[] {
  const symbols: { name: string; type: 'function' | 'variable' | 'class' | 'type' }[] = [];
  let content: string;

  try {
    content = readFileSync(filePath, 'utf-8');
  } catch {
    return symbols;
  }

  // Strip comments to avoid false positives
  const stripped = content
    .replace(/\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  // Collect function exports
  let match: RegExpExecArray | null;

  EXPORT_FUNCTION_RE.lastIndex = 0;
  while ((match = EXPORT_FUNCTION_RE.exec(stripped)) !== null) {
    symbols.push({ name: match[1], type: 'function' });
  }

  EXPORT_DEFAULT_FUNCTION_RE.lastIndex = 0;
  while ((match = EXPORT_DEFAULT_FUNCTION_RE.exec(stripped)) !== null) {
    symbols.push({ name: match[1], type: 'function' });
  }

  // Collect class exports
  EXPORT_CLASS_RE.lastIndex = 0;
  while ((match = EXPORT_CLASS_RE.exec(stripped)) !== null) {
    symbols.push({ name: match[1], type: 'class' });
  }

  EXPORT_DEFAULT_CLASS_RE.lastIndex = 0;
  while ((match = EXPORT_DEFAULT_CLASS_RE.exec(stripped)) !== null) {
    symbols.push({ name: match[1], type: 'class' });
  }

  // Collect variable exports
  EXPORT_VARIABLE_RE.lastIndex = 0;
  while ((match = EXPORT_VARIABLE_RE.exec(stripped)) !== null) {
    symbols.push({ name: match[1], type: 'variable' });
  }

  // Collect type exports
  EXPORT_TYPE_RE.lastIndex = 0;
  while ((match = EXPORT_TYPE_RE.exec(stripped)) !== null) {
    symbols.push({ name: match[1], type: 'type' });
  }

  // Collect interface exports
  EXPORT_INTERFACE_RE.lastIndex = 0;
  while ((match = EXPORT_INTERFACE_RE.exec(stripped)) !== null) {
    symbols.push({ name: match[1], type: 'type' });
  }

  // Collect named re-exports: export { foo, bar } or export { foo as bar }
  NAMED_EXPORT_RE.lastIndex = 0;
  while ((match = NAMED_EXPORT_RE.exec(stripped)) !== null) {
    const exportClause = match[1];
    const parts = exportClause.split(',');
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      // Handle "foo as bar" -> take "bar" (the exported name)
      const asMatch = trimmed.match(/(\w+)\s+as\s+(\w+)/);
      if (asMatch) {
        symbols.push({ name: asMatch[2], type: 'variable' });
      } else {
        const nameMatch = trimmed.match(/^(\w+)/);
        if (nameMatch) {
          symbols.push({ name: nameMatch[1], type: 'variable' });
        }
      }
    }
  }

  return symbols;
}

function discoverPackages(projectPath: string, explicitPackages?: string[]): string[] {
  if (explicitPackages && explicitPackages.length > 0) {
    return explicitPackages.map((p) => resolve(projectPath, p));
  }

  const packagePaths: string[] = [];

  // Check for monorepo configs
  const rootPkgPath = join(projectPath, 'package.json');
  if (!existsSync(rootPkgPath)) return packagePaths;

  let rootPkg: PackageJson;
  try {
    rootPkg = JSON.parse(readFileSync(rootPkgPath, 'utf-8'));
  } catch {
    return packagePaths;
  }

  const patterns: string[] = [];

  // Check pnpm-workspace.yaml
  const pnpmWorkspace = join(projectPath, 'pnpm-workspace.yaml');
  if (existsSync(pnpmWorkspace)) {
    try {
      const content = readFileSync(pnpmWorkspace, 'utf-8');
      // Simple YAML parsing for packages field
      const packagesMatch = content.match(/packages:\s*\n((?:\s+-\s+.+\n?)*)/);
      if (packagesMatch) {
        const lines = packagesMatch[1].split('\n').filter((l) => l.trim().startsWith('-'));
        for (const line of lines) {
          const pattern = line.replace(/^\s*-\s*/, '').trim().replace(/['"]/g, '');
          if (pattern) patterns.push(pattern);
        }
      }
    } catch {
      // ignore
    }
  }

  // Check workspaces in package.json
  if (rootPkg.workspaces) {
    const ws = Array.isArray(rootPkg.workspaces)
      ? rootPkg.workspaces
      : rootPkg.workspaces.packages;
    if (ws) patterns.push(...ws);
  }

  // Check lerna.json
  const lernaJson = join(projectPath, 'lerna.json');
  if (existsSync(lernaJson)) {
    try {
      const lerna = JSON.parse(readFileSync(lernaJson, 'utf-8'));
      if (lerna.packages) patterns.push(...lerna.packages);
    } catch {
      // ignore
    }
  }

  // Resolve patterns to actual directories
  for (const pattern of patterns) {
    if (pattern.includes('*')) {
      const baseDir = pattern.split('*')[0].replace(/\/$/, '');
      const baseFullPath = join(projectPath, baseDir);
      if (existsSync(baseFullPath) && statSync(baseFullPath).isDirectory()) {
        try {
          const entries = readdirSync(baseFullPath);
          for (const entry of entries) {
            const entryPath = join(baseFullPath, entry);
            if (statSync(entryPath).isDirectory()) {
              const pkgJson = join(entryPath, 'package.json');
              if (existsSync(pkgJson)) {
                packagePaths.push(entryPath);
              }
            }
          }
        } catch {
          // ignore
        }
      }
    } else {
      const fullPath = join(projectPath, pattern);
      if (existsSync(fullPath) && statSync(fullPath).isDirectory()) {
        packagePaths.push(fullPath);
      }
    }
  }

  return packagePaths;
}

function getPackageName(packagePath: string): string {
  const pkgJsonPath = join(packagePath, 'package.json');
  if (existsSync(pkgJsonPath)) {
    try {
      const pkg: PackageJson = JSON.parse(readFileSync(pkgJsonPath, 'utf-8'));
      return pkg.name || basename(packagePath);
    } catch {
      return basename(packagePath);
    }
  }
  return basename(packagePath);
}

export function buildGlobalSymbolTable(
  projectPath: string,
  packages: string[]
): Map<string, GlobalSymbolEntry[]> {
  const table = new Map<string, GlobalSymbolEntry[]>();
  const resolvedPackages = discoverPackages(projectPath, packages.length > 0 ? packages : undefined);

  // Performance protection: warn when >50 sub-packages
  if (resolvedPackages.length > 50) {
    console.warn(
      `[cross-package-tracker] Warning: ${resolvedPackages.length} sub-packages detected (>50). Processing in batches of 10 for performance.`
    );
  }

  // Process packages in batches of 10 for incremental symbol table building
  const BATCH_SIZE = 10;
  for (let batchStart = 0; batchStart < resolvedPackages.length; batchStart += BATCH_SIZE) {
    const batch = resolvedPackages.slice(batchStart, batchStart + BATCH_SIZE);

    for (const packagePath of batch) {
      const packageName = getPackageName(packagePath);
      const pkgJsonPath = join(packagePath, 'package.json');

      let pkg: PackageJson;
      try {
        pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf-8'));
      } catch {
        continue;
      }

      const exportPaths = resolveExportPath(packagePath, pkg);

      for (const exportPath of exportPaths) {
        const collected = collectExportedSymbolsFromFile(exportPath);
        for (const sym of collected) {
          const entry: GlobalSymbolEntry = {
            name: sym.name,
            packageName,
            packagePath,
            exportPath: relative(projectPath, exportPath),
            type: sym.type,
          };

          const existing = table.get(sym.name) || [];
          existing.push(entry);
          table.set(sym.name, existing);
        }
      }

      // Also scan src/ directory for barrel exports
      const srcDir = join(packagePath, 'src');
      if (existsSync(srcDir) && statSync(srcDir).isDirectory()) {
        scanDirectoryForExports(srcDir, packageName, packagePath, projectPath, table);
      }
    }
  }

  return table;
}

function scanDirectoryForExports(
  dir: string,
  packageName: string,
  packagePath: string,
  projectPath: string,
  table: Map<string, GlobalSymbolEntry[]>
): void {
  const extensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts']);

  try {
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      const stat = statSync(fullPath);

      if (stat.isDirectory()) {
        // Recurse into subdirectories (but not too deep)
        const depth = relative(packagePath, fullPath).split(/[\\/]/).length;
        if (depth < 4) {
          scanDirectoryForExports(fullPath, packageName, packagePath, projectPath, table);
        }
      } else if (stat.isFile()) {
        const ext = extname(entry);
        if (extensions.has(ext) && !entry.endsWith('.d.ts')) {
          const collected = collectExportedSymbolsFromFile(fullPath);
          for (const sym of collected) {
            const entry: GlobalSymbolEntry = {
              name: sym.name,
              packageName,
              packagePath,
              exportPath: relative(projectPath, fullPath),
              type: sym.type,
            };

            const existing = table.get(sym.name) || [];
            // Avoid duplicates
            if (!existing.some((e) => e.packageName === packageName && e.exportPath === entry.exportPath)) {
              existing.push(entry);
              table.set(sym.name, existing);
            }
          }
        }
      }
    }
  } catch {
    // ignore permission errors
  }
}

// =============================================================================
// 8.3 Cross-package import/require resolution
// =============================================================================

function getPackageBareName(packagePath: string): string {
  const pkgJsonPath = join(packagePath, 'package.json');
  if (existsSync(pkgJsonPath)) {
    try {
      const pkg: PackageJson = JSON.parse(readFileSync(pkgJsonPath, 'utf-8'));
      return pkg.name || basename(packagePath);
    } catch {
      return basename(packagePath);
    }
  }
  return basename(packagePath);
}

function buildPackageNameMap(projectPath: string, packagePaths: string[]): Map<string, string> {
  // Maps bare package name -> package directory path
  const nameMap = new Map<string, string>();
  for (const pp of packagePaths) {
    const name = getPackageBareName(pp);
    nameMap.set(name, pp);
  }
  return nameMap;
}

function buildExportsAliasMap(
  projectPath: string,
  packagePaths: string[]
): Map<string, { packageName: string; resolvedPath: string }> {
  // Maps sub-path import specifier -> { packageName, resolved file path }
  // e.g., '@myorg/pkg-a/utils' -> { packageName: '@myorg/pkg-a', resolvedPath: '...' }
  const aliasMap = new Map<string, { packageName: string; resolvedPath: string }>();

  for (const pp of packagePaths) {
    const pkgJsonPath = join(pp, 'package.json');
    let pkg: PackageJson;
    try {
      pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf-8'));
    } catch {
      continue;
    }

    if (!pkg.name || !pkg.exports || typeof pkg.exports !== 'object') continue;

    for (const [subPath, target] of Object.entries(pkg.exports)) {
      if (typeof target !== 'string' && typeof target !== 'object') continue;

      const importSpecifier =
        subPath === '.' ? pkg.name : `${pkg.name}/${subPath.replace(/^\.\//, '')}`;

      let resolvedTarget: string | undefined;
      if (typeof target === 'string') {
        resolvedTarget = target;
      } else if (target && typeof target === 'object') {
        resolvedTarget = target.import || target.default || target.require;
      }

      if (resolvedTarget) {
        const normalized = resolvedTarget.replace(/^\.\//, '').replace(/^\//, '');
        const fullPath = resolve(pp, normalized);
        // Try with extensions
        let finalPath = fullPath;
        if (!existsSync(finalPath)) {
          for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts']) {
            if (existsSync(finalPath + ext)) {
              finalPath = finalPath + ext;
              break;
            }
          }
        }
        if (existsSync(finalPath)) {
          aliasMap.set(importSpecifier, {
            packageName: pkg.name,
            resolvedPath: finalPath,
          });
        }
      }
    }
  }

  return aliasMap;
}

function extractImportedSymbols(content: string): { symbols: Set<string>; sources: string[] } {
  const symbols = new Set<string>();
  const sources: string[] = [];

  // Strip comments
  const stripped = content
    .replace(/\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  // Named imports: import { foo, bar as baz } from 'pkg'
  const namedImportRe = /import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = namedImportRe.exec(stripped)) !== null) {
    const importClause = match[1];
    const source = match[2];
    sources.push(source);
    const parts = importClause.split(',');
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      // Handle "foo as bar" -> take "foo" (the original name)
      const asMatch = trimmed.match(/(\w+)\s+as\s+(\w+)/);
      if (asMatch) {
        symbols.add(asMatch[1]);
      } else {
        const nameMatch = trimmed.match(/^(\w+)/);
        if (nameMatch) symbols.add(nameMatch[1]);
      }
    }
  }

  // Default imports: import foo from 'pkg'
  const defaultImportRe = /import\s+(\w+)\s+from\s*['"]([^'"]+)['"]/g;
  while ((match = defaultImportRe.exec(stripped)) !== null) {
    symbols.add(match[1]);
    sources.push(match[2]);
  }

  // Namespace imports: import * as ns from 'pkg' -- we can't know individual symbols
  // Dynamic imports: import('pkg') -- skip for now
  // require: const { foo } = require('pkg')
  const requireRe = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((match = requireRe.exec(stripped)) !== null) {
    sources.push(match[1]);
    // Try to find destructuring on the same or nearby line
    const destructRe = /(?:const|let|var)\s*\{([^}]+)\}\s*=\s*require/g;
    let destructMatch: RegExpExecArray | null;
    while ((destructMatch = destructRe.exec(stripped)) !== null) {
      const parts = destructMatch[1].split(',');
      for (const part of parts) {
        const name = part.trim().split(':')[0].trim().split('=')[0].trim();
        if (/^\w+$/.test(name)) {
          symbols.add(name);
        }
      }
    }
  }

  return { symbols, sources };
}

function isPackageImport(source: string, packageNames: Set<string>): string | null {
  // Check if source is a bare package name import
  if (packageNames.has(source)) return source;

  // Check if source starts with a scoped package name
  for (const name of packageNames) {
    if (source === name || source.startsWith(name + '/')) return name;
  }

  return null;
}

export function resolveCrossPackageImports(
  projectPath: string,
  packages: string[]
): Map<string, Set<string>> {
  // Returns: packageName (of the importing package) -> Set<importedSymbolName>
  const result = new Map<string, Set<string>>();
  const resolvedPackages = discoverPackages(projectPath, packages.length > 0 ? packages : undefined);

  // Build name lookup
  const packageNames = new Set<string>();
  const nameToPath = new Map<string, string>();
  for (const pp of resolvedPackages) {
    const name = getPackageBareName(pp);
    packageNames.add(name);
    nameToPath.set(name, pp);
  }

  // Build exports alias map
  const aliasMap = buildExportsAliasMap(projectPath, resolvedPackages);

  // Scan all source files in each package for imports
  const extensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts']);

  for (const packagePath of resolvedPackages) {
    const packageName = getPackageBareName(packagePath);
    const importedSymbols = new Set<string>();

    const sourceFiles = collectSourceFiles(packagePath, extensions);

    for (const filePath of sourceFiles) {
      let content: string;
      try {
        content = readFileSync(filePath, 'utf-8');
      } catch {
        continue;
      }

      const { symbols, sources } = extractImportedSymbols(content);

      for (const source of sources) {
        // Check bare package name
        const matchedPkg = isPackageImport(source, packageNames);
        if (matchedPkg && matchedPkg !== packageName) {
          // This package imports from another package in the monorepo
          for (const sym of symbols) {
            importedSymbols.add(sym);
          }
        }

        // Check exports alias map for sub-path imports
        if (aliasMap.has(source)) {
          const alias = aliasMap.get(source)!;
          if (alias.packageName !== packageName) {
            for (const sym of symbols) {
              importedSymbols.add(sym);
            }
          }
        }
      }
    }

    if (importedSymbols.size > 0) {
      result.set(packageName, importedSymbols);
    }
  }

  return result;
}

function collectSourceFiles(dir: string, extensions: Set<string>): string[] {
  const files: string[] = [];

  function walk(d: string) {
    let entries: string[];
    try {
      entries = readdirSync(d);
    } catch {
      return;
    }

    for (const entry of entries) {
      // Skip node_modules and common non-source directories
      if (entry === 'node_modules' || entry === '.git' || entry === 'dist' || entry === 'build') {
        continue;
      }

      const fullPath = join(d, entry);
      let stat;
      try {
        stat = statSync(fullPath);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile()) {
        const ext = extname(entry);
        if (extensions.has(ext) || entry.endsWith('.d.ts')) {
          files.push(fullPath);
        }
      }
    }
  }

  walk(dir);
  return files;
}

// =============================================================================
// 8.4 Cross-package reference judgment
// =============================================================================

export function isCrossPackageReferenced(
  symbolName: string,
  fromPackage: string,
  globalTable: Map<string, GlobalSymbolEntry[]>,
  imports: Map<string, Set<string>>
): boolean {
  // Check if any other package imports this symbol
  for (const [importingPackage, importedSymbols] of imports) {
    if (importingPackage === fromPackage) continue;
    if (importedSymbols.has(symbolName)) {
      // Verify the symbol actually belongs to fromPackage
      const entries = globalTable.get(symbolName);
      if (entries && entries.some((e) => e.packageName === fromPackage)) {
        return true;
      }
    }
  }

  return false;
}

// =============================================================================
// 8.5 crossPackageReferences field output
// =============================================================================

export interface CrossPackageReference {
  symbolName: string;
  referencedBy: string[]; // list of package names
}

export function annotateCrossPackageReferences(
  items: DeadCodeItem[],
  projectPath: string,
  packages: string[]
): DeadCodeItem[] {
  // Build the global symbol table and import map
  const globalTable = buildGlobalSymbolTable(projectPath, packages);
  const imports = resolveCrossPackageImports(projectPath, packages);

  // Build a reverse lookup: symbolName -> list of packages that import it
  const symbolImporters = new Map<string, string[]>();
  for (const [importingPkg, importedSymbols] of imports) {
    for (const sym of importedSymbols) {
      const importers = symbolImporters.get(sym) || [];
      importers.push(importingPkg);
      symbolImporters.set(sym, importers);
    }
  }

  // Resolve package paths for matching items to packages
  const resolvedPackages = discoverPackages(projectPath, packages.length > 0 ? packages : undefined);

  // Annotate items
  for (const item of items) {
    // Determine which package this item belongs to
    const itemFullPath = resolve(projectPath, item.file);
    let owningPackage: string | null = null;

    for (const pp of resolvedPackages) {
      if (itemFullPath.startsWith(pp + '/') || itemFullPath.startsWith(pp + '\\')) {
        owningPackage = getPackageBareName(pp);
        break;
      }
    }

    if (!owningPackage) continue;

    // Check if this symbol is referenced by other packages
    const importers = symbolImporters.get(item.name);
    if (importers && importers.length > 0) {
      const crossPackageImporters = importers.filter((p) => p !== owningPackage);
      if (crossPackageImporters.length > 0) {
        // This symbol is referenced cross-package
        const ref: CrossPackageReference = {
          symbolName: item.name,
          referencedBy: crossPackageImporters,
        };

        // Add the crossPackageReferences field
        (item as DeadCodeItem & { crossPackageReferences?: CrossPackageReference[] }).crossPackageReferences = [
          ...((item as DeadCodeItem & { crossPackageReferences?: CrossPackageReference[] }).crossPackageReferences || []),
          ref,
        ];

        // Update confidence to medium
        item.confidence = 'medium';
        item.confidenceReason = 'cross_package_reference';
      }
    }
  }

  return items;
}
