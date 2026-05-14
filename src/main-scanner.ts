import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname, basename } from 'node:path';
import { detectLanguages, SupportedLanguage, LanguageDetectionResult } from './analyzers/language-detector.js';
import { DeadCodeItem } from './types.js';
import { scanJavaScriptTypeScript } from './scanners/js-ts-scanner.js';
import { scanPython } from './scanners/python-scanner.js';
import { scanGo } from './scanners/go-scanner.js';
import { scanRust } from './scanners/rust-scanner.js';
import { scanWithRegex } from './scanners/regex-scanner.js';
import { detectEntryFiles } from './analyzers/entry-detector.js';
import { markSuspiciousDeadCode } from './analyzers/suspicious-detector.js';
import { scanJava } from './scanners/java-scanner.js';
import { scanCSharp } from './scanners/csharp-scanner.js';
import { scanKotlin } from './scanners/kotlin-scanner.js';
import { scanSwift } from './scanners/swift-scanner.js';
import {
  filterTestDeadCode,
  generateTestFileStats,
  type TestDeadCodeItem,
  type TestFileStats,
} from './utils/test-file-handler.js';

export interface ScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  languages?: SupportedLanguage[];
  timeout?: number;
  maxFileSize?: number;
  entryFiles?: string[];
  perPackage?: boolean;
  includeTests?: boolean;
}

export interface ScanResult {
  items: TestDeadCodeItem[];
  summary: {
    totalItems: number;
    unusedFunctions: number;
    unusedVariables: number;
    unusedFiles: number;
    deadBranches: number;
    deprecatedConfigs: number;
    filesScanned: number;
    languagesDetected: SupportedLanguage[];
    errors: string[];
    testFileStats?: TestFileStats;
  };
  errors: string[];
  skippedFiles: { file: string; reason: string }[];
  warnings: string[];
}

const DEFAULT_TIMEOUT = 120000;
const DEFAULT_MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const SINGLE_FILE_TIMEOUT = 60000; // 60 seconds for single file scan

// Decorator classes that should be excluded by default (framework patterns)
const DECORATOR_CLASS_PATTERNS = [
  // Python decorators
  /^@dataclass$/,
  /^@Entity$/,
  /^@Service$/,
  /^@Component$/,
  /^@Injectable$/,
  /^@NgModule$/,
  /^@Directive$/,
  /^@Pipe$/,
  // Java/Spring annotations
  /^@RestController$/,
  /^@Controller$/,
  /^@Service$/,
  /^@Repository$/,
  /^@Component$/,
  /^@Configuration$/,
  /^@Bean$/,
  // C# attributes
  /^\[Entity\]$/,
  /^\[Service\]$/,
  /^\[Controller\]$/,
];

// Decorator-registered function patterns (should be marked as suspected)
const DECORATOR_REGISTRATION_PATTERNS = [
  // Python Flask/FastAPI routes
  /^@app\.\w+$/,
  /^@router\.\w+$/,
  /^@pytest\.fixture$/,
  /^@pytest\.mark/,
  // JavaScript/TypeScript decorators
  /^@Component$/,
  /^@Injectable$/,
  /^@Controller$/,
  /^@Get$/,
  /^@Post$/,
  /^@Put$/,
  /^@Delete$/,
  /^@Patch$/,
];

let idCounter = 5000;

function generateId(): string {
  return `DC-${String(++idCounter).padStart(3, '0')}`;
}

function isBinaryFile(filePath: string): boolean {
  try {
    const buffer = readFileSync(filePath);
    const chunk = buffer.slice(0, 8192);

    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] === 0) {
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

function isLargeFile(filePath: string, maxSize: number): boolean {
  try {
    const stat = statSync(filePath);
    return stat.size > maxSize;
  } catch {
    return false;
  }
}

function detectDeadBranches(projectPath: string, excludePaths: string[], languages?: SupportedLanguage[]): DeadCodeItem[] {
  const items: DeadCodeItem[] = [];

  // Map languages to file extensions
  const langExtensions: Record<string, string[]> = {
    javascript: ['.js', '.jsx', '.mjs', '.cjs'],
    typescript: ['.ts', '.tsx', '.mts', '.cts'],
    python: ['.py', '.pyi'],
    go: ['.go'],
    rust: ['.rs'],
  };

  const extensions = new Set<string>();
  const langs = languages || ['javascript', 'typescript', 'python', 'go', 'rust'];
  for (const lang of langs) {
    for (const ext of langExtensions[lang] || []) {
      extensions.add(ext);
    }
  }

  // Binary extension blacklist
  const binaryExtensions = new Set(['.wasm', '.so', '.dll', '.exe', '.dylib', '.bin', '.o', '.obj', '.class']);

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

          // Skip binary files
          if (binaryExtensions.has(ext)) {
            continue;
          }

          if (extensions.has(ext)) {
            // Skip large files (>10MB)
            if (isLargeFile(fullPath, DEFAULT_MAX_FILE_SIZE)) {
              continue;
            }

            // Skip binary files (by content check)
            if (isBinaryFile(fullPath)) {
              continue;
            }

            try {
              const content = readFileSync(fullPath, 'utf-8');
              const deadBranches = findDeadBranchesInCode(content, relativePath, ext);
              items.push(...deadBranches);
            } catch {
              // ignore read errors
            }
          }
        }
      }
    } catch {
      // ignore permission errors
    }
  }

  walk(projectPath);
  return items;
}

function findDeadBranchesInCode(content: string, filePath: string, ext: string): DeadCodeItem[] {
  const items: DeadCodeItem[] = [];
  const lines = content.split('\n');

  // JS/TS patterns
  const jsTsPatterns = [
    /if\s*\(\s*false\s*\)/,
    /if\s*\(\s*null\s*\)/,
    /if\s*\(\s*undefined\s*\)/,
    /if\s*\(\s*0\s*\)/,
    /if\s*\(\s*""\s*\)/,
    /if\s*\(\s*''\s*\)/,
    /if\s*\(\s*!\s*true\s*\)/,
  ];

  // Python patterns
  const pythonPatterns = [
    /if\s+False\s*:/,
    /if\s+0\s*:/,
    /if\s+None\s*:/,
    /if\s+""\s*:/,
    /if\s+''\s*:/,
    /if\s+not\s+True\s*:/,
  ];

  // Go patterns
  const goPatterns = [
    /if\s+false\s*\{/,
    /if\s+0\s*\{/,
    /if\s+nil\s*\{/,
  ];

  // Rust patterns
  const rustPatterns = [
    /if\s+false\s*\{/,
    /if\s+0\s*\{/,
  ];

  // Conditional compilation patterns (C/C++ style)
  const condCompPatterns = [
    /#ifdef\s+DISABLED/,
    /#if\s+0/,
  ];

  let patterns: RegExp[];
  if (['.py', '.pyi'].includes(ext)) {
    patterns = pythonPatterns;
  } else if (ext === '.go') {
    patterns = goPatterns;
  } else if (ext === '.rs') {
    patterns = rustPatterns;
  } else {
    patterns = jsTsPatterns;
  }

  // Always check conditional compilation patterns
  const allPatterns = [...patterns, ...condCompPatterns];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    for (const pattern of allPatterns) {
      if (pattern.test(line)) {
        items.push({
          id: generateId(),
          type: 'dead_branch',
          name: line.slice(0, 50),
          file: filePath,
          startLine: i + 1,
          endLine: i + 1,
          lineCount: 1,
          confidence: 'high',
          codeSnippet: lines.slice(i, i + 3).join('\n'),
          referencedBy: [],
          references: [],
        });
      }
    }
  }

  return items;
}

function detectDeprecatedConfigs(projectPath: string, excludePaths: string[]): DeadCodeItem[] {
  const items: DeadCodeItem[] = [];

  const deprecatedFiles = [
    '.babelrc',
    '.eslintrc',
    '.eslintrc.js',
    '.eslintrc.json',
    '.prettierrc',
    '.prettierrc.js',
    '.prettierrc.json',
    'tslint.json',
    'jspm_packages',
  ];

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
          if (deprecatedFiles.includes(entry)) {
            items.push({
              id: generateId(),
              type: 'deprecated_config',
              name: entry,
              file: relativePath,
              startLine: 1,
              endLine: 1,
              lineCount: 1,
              confidence: 'medium',
              confidenceReason: 'deprecated_config_file',
              codeSnippet: '',
              referencedBy: [],
              references: [],
            });
          } else {
            walk(fullPath);
          }
        } else if (stat.isFile()) {
          // Skip binary files
          if (isBinaryFile(fullPath)) {
            continue;
          }

          if (deprecatedFiles.includes(entry)) {
            items.push({
              id: generateId(),
              type: 'deprecated_config',
              name: entry,
              file: relativePath,
              startLine: 1,
              endLine: 1,
              lineCount: 1,
              confidence: 'medium',
              confidenceReason: 'deprecated_config_file',
              codeSnippet: '',
              referencedBy: [],
              references: [],
            });
          }
        }
      }
    } catch {
      // ignore permission errors
    }
  }

  walk(projectPath);
  return items;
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
    const globMatch = matchGlobPattern(normalizedPath, normalizedExclude);
    if (globMatch) {
      return true;
    }
  }

  return false;
}

// Debug helper - call this to verify glob matching
function _debugGlobMatch(path: string, pattern: string): boolean {
  return matchGlobPattern(path.replace(/\\/g, '/'), pattern.replace(/\\/g, '/'));
}

function matchGlobPattern(path: string, pattern: string): boolean {
  // Remove trailing /
  let p = pattern.replace(/\/$/, '');

  let regexStr = '';
  let i = 0;
  while (i < p.length) {
    const c = p[i];
    if (c === '*' && p[i + 1] === '*') {
      // ** matches everything including /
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

function filterDecoratorClasses(items: DeadCodeItem[]): DeadCodeItem[] {
  return items.filter(item => {
    // Check if this is a decorator class that should be excluded
    if (item.type === 'unused_variable' && item.codeSnippet) {
      const snippet = item.codeSnippet;
      for (const pattern of DECORATOR_CLASS_PATTERNS) {
        // Check if the line before the class definition has a decorator
        const lines = snippet.split('\n');
        for (const line of lines) {
          if (pattern.test(line.trim())) {
            return false; // Exclude this item
          }
        }
      }
    }

    // Check if this is a decorator-registered function (mark as suspected)
    if (item.type === 'unused_function' && item.codeSnippet) {
      const snippet = item.codeSnippet;
      const lines = snippet.split('\n');
      for (const line of lines) {
        for (const pattern of DECORATOR_REGISTRATION_PATTERNS) {
          if (pattern.test(line.trim())) {
            // Mark as suspected but don't exclude
            if (item.confidence === 'high') {
              item.confidence = 'medium';
              item.confidenceReason = 'decorator_registration';
            }
            break;
          }
        }
      }
    }

    return true;
  });
}

export async function scanProject(config: ScannerConfig): Promise<ScanResult> {
  const {
    projectPath,
    excludePaths = [],
    excludeExports = false,
    excludeTypes = false,
    languages: specifiedLanguages,
    timeout = DEFAULT_TIMEOUT,
    maxFileSize = DEFAULT_MAX_FILE_SIZE,
    perPackage = false,
    includeTests = false,
  } = config;

  const errors: string[] = [];
  const warnings: string[] = [];
  const skippedFiles: { file: string; reason: string }[] = [];
  const allItems: DeadCodeItem[] = [];

  const detection = detectLanguages(projectPath);
  const languages = specifiedLanguages || detection.languages;

  if (languages.length === 0) {
    return {
      items: [],
      summary: {
        totalItems: 0,
        unusedFunctions: 0,
        unusedVariables: 0,
        unusedFiles: 0,
        deadBranches: 0,
        deprecatedConfigs: 0,
        filesScanned: 0,
        languagesDetected: [],
        errors: ['No supported languages detected'],
      },
      errors: ['No supported languages detected'],
      skippedFiles: [],
      warnings: [],
    };
  }

  // Handle Monorepo per-package scanning
  if (perPackage && detection.isMonorepo && detection.packages) {
    return await scanMonorepoPackages(projectPath, detection.packages, {
      excludePaths,
      excludeExports,
      excludeTypes,
      languages,
      timeout,
      maxFileSize,
      includeTests,
    });
  }

  // Detect entry files
  const entryInfo = detectEntryFiles(projectPath, languages);
  const entryFiles = entryInfo.files;
  if (entryFiles.length > 0) {
    warnings.push(`Detected ${entryFiles.length} entry file(s): ${entryFiles.map(f => basename(f)).join(', ')}`);
  }

  const scannerConfig = {
    projectPath,
    excludePaths,
    excludeExports,
    excludeTypes,
    entryFiles,
  };

  if (languages.includes('javascript') || languages.includes('typescript')) {
    try {
      const jsTsItems = scanJavaScriptTypeScript(scannerConfig);
      allItems.push(...jsTsItems);
    } catch (error) {
      errors.push(`JS/TS scan failed: ${error}`);
      skippedFiles.push({ file: 'JS/TS files', reason: `Scan error: ${error}` });
    }
  }

  if (languages.includes('python')) {
    try {
      const pythonItems = scanPython(scannerConfig);
      allItems.push(...pythonItems);
    } catch (error) {
      errors.push(`Python scan failed: ${error}`);
      skippedFiles.push({ file: 'Python files', reason: `Scan error: ${error}` });
    }
  }

  if (languages.includes('go')) {
    try {
      const goItems = scanGo(scannerConfig);
      allItems.push(...goItems);
    } catch (error) {
      errors.push(`Go scan failed: ${error}`);
      skippedFiles.push({ file: 'Go files', reason: `Scan error: ${error}` });
    }
  }

  if (languages.includes('rust')) {
    try {
      const rustItems = scanRust(scannerConfig);
      allItems.push(...rustItems);
    } catch (error) {
      errors.push(`Rust scan failed: ${error}`);
      skippedFiles.push({ file: 'Rust files', reason: `Scan error: ${error}` });
    }
  }

  if (languages.includes('java')) {
    try {
      const javaItems = scanJava(scannerConfig);
      allItems.push(...javaItems);
    } catch (error) {
      errors.push(`Java scan failed: ${error}`);
      skippedFiles.push({ file: 'Java files', reason: `Scan error: ${error}` });
    }
  }

  if (languages.includes('csharp')) {
    try {
      const csItems = scanCSharp(scannerConfig);
      allItems.push(...csItems);
    } catch (error) {
      errors.push(`C# scan failed: ${error}`);
      skippedFiles.push({ file: 'C# files', reason: `Scan error: ${error}` });
    }
  }

  if (languages.includes('kotlin')) {
    try {
      const kotlinItems = scanKotlin(scannerConfig);
      allItems.push(...kotlinItems);
    } catch (error) {
      errors.push(`Kotlin scan failed: ${error}`);
      skippedFiles.push({ file: 'Kotlin files', reason: `Scan error: ${error}` });
    }
  }

  if (languages.includes('swift')) {
    try {
      const swiftItems = scanSwift(scannerConfig);
      allItems.push(...swiftItems);
    } catch (error) {
      errors.push(`Swift scan failed: ${error}`);
      skippedFiles.push({ file: 'Swift files', reason: `Scan error: ${error}` });
    }
  }

  try {
    const regexConfig = {
      ...scannerConfig,
      languages,
    };
    const regexItems = scanWithRegex(regexConfig);
    allItems.push(...regexItems);
  } catch (error) {
    errors.push(`Regex scan failed: ${error}`);
  }

  // Detect dead branches for all languages
  try {
    const deadBranches = detectDeadBranches(projectPath, excludePaths, languages);
    allItems.push(...deadBranches);
  } catch (error) {
    errors.push(`Dead branch detection failed: ${error}`);
  }

  try {
    const deprecatedConfigs = detectDeprecatedConfigs(projectPath, excludePaths);
    allItems.push(...deprecatedConfigs);
  } catch (error) {
    errors.push(`Deprecated config detection failed: ${error}`);
  }

  const uniqueItems = deduplicateItems(allItems);

  // Filter out decorator classes and mark decorator-registered functions
  const filteredItems = filterDecoratorClasses(uniqueItems);

  // Mark suspicious dead code (dynamic_call, dynamic_import, global_registration)
  try {
    const allContents = new Map<string, string>();
    // Collect file contents for suspicious analysis
    for (const item of filteredItems) {
      const fullPath = join(projectPath, item.file);
      if (!allContents.has(item.file) && existsSync(fullPath)) {
        try {
          allContents.set(item.file, readFileSync(fullPath, 'utf-8'));
        } catch {
          // ignore read errors
        }
      }
    }
    markSuspiciousDeadCode(uniqueItems, projectPath, allContents);
  } catch (error) {
    warnings.push(`Suspicious pattern detection failed: ${error}`);
  }

  // Apply test file filtering/annotation (10.4)
  const testFileConfig = { includeTests, excludePaths };
  const annotatedItems = filterTestDeadCode(filteredItems, testFileConfig);

  // Generate test file stats if any test items exist
  const testItems = annotatedItems.filter((item) => item.testType !== undefined);
  const testFileStats = testItems.length > 0
    ? generateTestFileStats(testItems as TestDeadCodeItem[])
    : undefined;

  const summary = {
    totalItems: annotatedItems.length,
    unusedFunctions: annotatedItems.filter((item) => item.type === 'unused_function').length,
    unusedVariables: annotatedItems.filter((item) => item.type === 'unused_variable').length,
    unusedFiles: annotatedItems.filter((item) => item.type === 'unused_file').length,
    deadBranches: annotatedItems.filter((item) => item.type === 'dead_branch').length,
    deprecatedConfigs: annotatedItems.filter((item) => item.type === 'deprecated_config').length,
    filesScanned: new Set(annotatedItems.map((item) => item.file)).size,
    languagesDetected: languages,
    errors,
    testFileStats,
  };

  return {
    items: annotatedItems,
    summary,
    errors,
    skippedFiles,
    warnings,
  };
}

async function scanMonorepoPackages(
  projectPath: string,
  packages: string[],
  config: Omit<ScannerConfig, 'projectPath' | 'perPackage'>
): Promise<ScanResult> {
  const allItems: DeadCodeItem[] = [];
  const allErrors: string[] = [];
  const allWarnings: string[] = [];
  const allSkippedFiles: { file: string; reason: string }[] = [];
  const allLanguages = new Set<SupportedLanguage>();

  for (const packagePattern of packages) {
    // Resolve package paths (handle glob patterns like packages/*)
    const packageDirs = resolvePackagePaths(projectPath, packagePattern);

    for (const packageDir of packageDirs) {
      const packageName = basename(packageDir);
      const relativePath = relative(projectPath, packageDir);

      try {
        // Detect languages for this package
        const packageDetection = detectLanguages(packageDir);
        const packageLanguages = config.languages || packageDetection.languages;

        if (packageLanguages.length === 0) {
          allWarnings.push(`Package ${packageName}: No supported languages detected`);
          continue;
        }

        for (const lang of packageLanguages) {
          allLanguages.add(lang);
        }

        // Detect entry files for this package
        const entryInfo = detectEntryFiles(packageDir, packageLanguages);

        const packageConfig: ScannerConfig = {
          projectPath: packageDir,
          excludePaths: config.excludePaths,
          excludeExports: config.excludeExports,
          excludeTypes: config.excludeTypes,
          languages: packageLanguages,
          timeout: config.timeout,
          maxFileSize: config.maxFileSize,
          entryFiles: entryInfo.files,
          perPackage: false, // Don't recurse into sub-packages
          includeTests: config.includeTests,
        };

        const result = await scanProject(packageConfig);

        // Prefix item names with package name for clarity
        for (const item of result.items) {
          item.file = `${relativePath}/${item.file}`;
          allItems.push(item);
        }

        allErrors.push(...result.errors);
        allWarnings.push(...(result.warnings || []));
        allSkippedFiles.push(...(result.skippedFiles || []));
      } catch (error) {
        allErrors.push(`Package ${packageName} scan failed: ${error}`);
      }
    }
  }

  const uniqueItems = deduplicateItems(allItems) as TestDeadCodeItem[];

  // Generate test file stats for monorepo aggregate
  const testItems = uniqueItems.filter((item) => item.testType !== undefined);
  const testFileStats = testItems.length > 0
    ? generateTestFileStats(testItems)
    : undefined;

  return {
    items: uniqueItems,
    summary: {
      totalItems: uniqueItems.length,
      unusedFunctions: uniqueItems.filter((item) => item.type === 'unused_function').length,
      unusedVariables: uniqueItems.filter((item) => item.type === 'unused_variable').length,
      unusedFiles: uniqueItems.filter((item) => item.type === 'unused_file').length,
      deadBranches: uniqueItems.filter((item) => item.type === 'dead_branch').length,
      deprecatedConfigs: uniqueItems.filter((item) => item.type === 'deprecated_config').length,
      filesScanned: new Set(uniqueItems.map((item) => item.file)).size,
      languagesDetected: Array.from(allLanguages),
      errors: allErrors,
      testFileStats,
    },
    errors: allErrors,
    skippedFiles: allSkippedFiles,
    warnings: allWarnings,
  };
}

function resolvePackagePaths(projectPath: string, pattern: string): string[] {
  const paths: string[] = [];

  // Handle simple directory paths
  const fullPath = join(projectPath, pattern);
  if (existsSync(fullPath) && statSync(fullPath).isDirectory()) {
    paths.push(fullPath);
    return paths;
  }

  // Handle glob-like patterns (e.g., packages/*)
  if (pattern.includes('*')) {
    const baseDir = pattern.split('*')[0].replace(/\/$/, '');
    const baseFullPath = join(projectPath, baseDir);

    if (existsSync(baseFullPath) && statSync(baseFullPath).isDirectory()) {
      try {
        const entries = require('node:fs').readdirSync(baseFullPath);
        for (const entry of entries) {
          const entryPath = join(baseFullPath, entry);
          if (statSync(entryPath).isDirectory()) {
            paths.push(entryPath);
          }
        }
      } catch {
        // ignore permission errors
      }
    }
  }

  return paths;
}

function deduplicateItems(items: DeadCodeItem[]): DeadCodeItem[] {
  const seen = new Map<string, DeadCodeItem>();

  for (const item of items) {
    const key = `${item.file}:${item.startLine}:${item.name}`;

    if (!seen.has(key)) {
      seen.set(key, item);
    } else {
      const existing = seen.get(key)!;
      if (item.confidence === 'high' && existing.confidence !== 'high') {
        seen.set(key, item);
      }
    }
  }

  return Array.from(seen.values());
}
