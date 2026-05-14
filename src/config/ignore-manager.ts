import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// =============================================================================
// Types
// =============================================================================

export interface IgnoreConfig {
  filePatterns: string[];      // .deadcodeignore patterns
  negationPatterns: string[];  // patterns starting with !
  symbolPatterns: string[];    // dead-code-ignore: symbol1,symbol2
}

export interface IgnoreManager {
  isFileIgnored(filePath: string): boolean;
  isSymbolIgnored(symbolName: string, filePath: string): boolean;
  isLineIgnored(filePath: string, lineNumber: number): boolean;
  getIgnoredRanges(filePath: string): IgnoredRange[];
}

export interface IgnoredRange {
  startLine: number;
  endLine: number;
}

// =============================================================================
// SubTask 19.1: .deadcodeignore File Parsing
// =============================================================================

const IGNORE_FILE_NAME = '.deadcodeignore';

export function loadIgnoreConfig(projectPath: string): IgnoreConfig {
  const config: IgnoreConfig = {
    filePatterns: [],
    negationPatterns: [],
    symbolPatterns: [],
  };

  const ignoreFilePath = join(projectPath, IGNORE_FILE_NAME);
  if (!existsSync(ignoreFilePath)) {
    return config;
  }

  try {
    const content = readFileSync(ignoreFilePath, 'utf-8');
    parseIgnoreFile(content, config);
  } catch (error) {
    console.warn(`[警告] 加载 .deadcodeignore 文件失败: ${error}`);
  }

  return config;
}

function parseIgnoreFile(content: string, config: IgnoreConfig): void {
  const lines = content.split('\n');

  for (const rawLine of lines) {
    const line = rawLine.trim();

    // Skip empty lines
    if (!line) {
      continue;
    }

    // Symbol-level ignore: # dead-code-ignore: symbol1, symbol2
    // Must check BEFORE the general comment skip, since this is a special comment
    const symbolMatch = line.match(/^#\s*dead-code-ignore:\s*(.+)$/);
    if (symbolMatch) {
      const symbols = symbolMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      config.symbolPatterns.push(...symbols);
      continue;
    }

    // Skip regular comments
    if (line.startsWith('#')) {
      continue;
    }

    // Negation pattern: !pattern
    if (line.startsWith('!')) {
      config.negationPatterns.push(line.slice(1));
      continue;
    }

    // Regular file pattern
    config.filePatterns.push(line);
  }
}

// =============================================================================
// SubTask 19.2: Source Code Ignore Comment Parsing
// =============================================================================

// Comment patterns for different languages
const IGNORE_NEXT_PATTERNS: RegExp[] = [
  // JavaScript/TypeScript: /* dead-code-ignore-next */ or // dead-code-ignore-next-line
  /\/\*\s*dead-code-ignore-next\s*\*\//,
  /\/\/\s*dead-code-ignore-next-line/,
  // Python: # dead-code-ignore-next-line
  /#\s*dead-code-ignore-next-line/,
  // Go: // dead-code-ignore-next-line
  /\/\/\s*dead-code-ignore-next-line/,
  // Java/C#/Kotlin/Swift: // dead-code-ignore-next-line
  /\/\/\s*dead-code-ignore-next-line/,
];

const IGNORE_START_PATTERNS: RegExp[] = [
  // JavaScript/TypeScript
  /\/\*\s*dead-code-ignore-start\s*\*\//,
  /\/\/\s*dead-code-ignore-start/,
  // Python
  /#\s*dead-code-ignore-start/,
  // Go/Java/C#/Kotlin/Swift
  /\/\/\s*dead-code-ignore-start/,
];

const IGNORE_END_PATTERNS: RegExp[] = [
  // JavaScript/TypeScript
  /\/\*\s*dead-code-ignore-end\s*\*\//,
  /\/\/\s*dead-code-ignore-end/,
  // Python
  /#\s*dead-code-ignore-end/,
  // Go/Java/C#/Kotlin/Swift
  /\/\/\s*dead-code-ignore-end/,
];

export function parseIgnoreComments(
  fileContent: string
): { ignoredLines: Set<number>; ignoredRanges: IgnoredRange[] } {
  const lines = fileContent.split('\n');
  const ignoredLines = new Set<number>();
  const ignoredRanges: IgnoredRange[] = [];

  let inRange = false;
  let rangeStart = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const lineNum = i + 1; // 1-based

    // Check for ignore-next patterns
    let isIgnoreNext = false;
    for (const pattern of IGNORE_NEXT_PATTERNS) {
      if (pattern.test(line)) {
        isIgnoreNext = true;
        break;
      }
    }

    if (isIgnoreNext) {
      // The NEXT line is ignored
      if (i + 1 < lines.length) {
        ignoredLines.add(lineNum + 1);
      }
      continue;
    }

    // Check for ignore-start patterns
    let isStart = false;
    for (const pattern of IGNORE_START_PATTERNS) {
      if (pattern.test(line)) {
        isStart = true;
        break;
      }
    }

    if (isStart) {
      inRange = true;
      rangeStart = lineNum + 1; // start ignoring from the NEXT line
      continue;
    }

    // Check for ignore-end patterns
    let isEnd = false;
    for (const pattern of IGNORE_END_PATTERNS) {
      if (pattern.test(line)) {
        isEnd = true;
        break;
      }
    }

    if (isEnd && inRange) {
      inRange = false;
      ignoredRanges.push({ startLine: rangeStart, endLine: lineNum - 1 });
      continue;
    }
  }

  // If still in range at end of file, close it
  if (inRange) {
    ignoredRanges.push({ startLine: rangeStart, endLine: lines.length });
  }

  return { ignoredLines, ignoredRanges };
}

// =============================================================================
// Ignore Manager (SubTask 19.3: Priority Logic)
// =============================================================================

/**
 * Create an IgnoreManager that handles all ignore logic.
 * Priority: source comments > .deadcodeignore whitelist > default exclusions
 */
export function createIgnoreManager(
  projectPath: string,
  fileContents?: Map<string, string>
): IgnoreManager {
  const config = loadIgnoreConfig(projectPath);

  // Pre-parse ignore comments for provided file contents
  const fileIgnoreData = new Map<string, { ignoredLines: Set<number>; ignoredRanges: IgnoredRange[] }>();

  if (fileContents) {
    for (const [filePath, content] of fileContents) {
      fileIgnoreData.set(filePath, parseIgnoreComments(content));
    }
  }

  return {
    isFileIgnored(filePath: string): boolean {
      const normalizedPath = filePath.replace(/\\/g, '/');

      // Check negation patterns first (they un-ignore)
      for (const pattern of config.negationPatterns) {
        if (matchGitignorePattern(normalizedPath, pattern)) {
          return false; // explicitly NOT ignored
        }
      }

      // Check regular patterns
      for (const pattern of config.filePatterns) {
        if (matchGitignorePattern(normalizedPath, pattern)) {
          return true;
        }
      }

      return false;
    },

    isSymbolIgnored(symbolName: string, filePath: string): boolean {
      // Check symbol-level ignores from .deadcodeignore
      if (config.symbolPatterns.includes(symbolName)) {
        return true;
      }

      // Check source-level ignore comments for the file
      const ignoreData = fileIgnoreData.get(filePath);
      if (ignoreData) {
        // Symbol-level ignore is handled at the comment level, not per-symbol
        // This check is for the file-level .deadcodeignore symbol patterns
      }

      return false;
    },

    isLineIgnored(filePath: string, lineNumber: number): boolean {
      const ignoreData = fileIgnoreData.get(filePath);
      if (!ignoreData) return false;

      // Check direct line ignores (from ignore-next comments)
      if (ignoreData.ignoredLines.has(lineNumber)) {
        return true;
      }

      // Check range ignores (from ignore-start/end comments)
      for (const range of ignoreData.ignoredRanges) {
        if (lineNumber >= range.startLine && lineNumber <= range.endLine) {
          return true;
        }
      }

      return false;
    },

    getIgnoredRanges(filePath: string): IgnoredRange[] {
      const ignoreData = fileIgnoreData.get(filePath);
      return ignoreData?.ignoredRanges ?? [];
    },
  };
}

// =============================================================================
// .gitignore-compatible Pattern Matching
// =============================================================================

/**
 * Match a file path against a gitignore-style pattern.
 * Supports:
 *   - Literal paths
 *   - Directory matching (pattern ending with /)
 *   - Wildcards (*, **, ?)
 *   - Negation is handled externally
 */
function matchGitignorePattern(filePath: string, pattern: string): boolean {
  // Normalize
  const normalizedPath = filePath.replace(/\\/g, '/');
  let normalizedPattern = pattern.replace(/\\/g, '/');

  // Remove leading /
  normalizedPattern = normalizedPattern.replace(/^\//, '');

  // Directory pattern (ending with /) matches any file in that directory
  const isDirPattern = normalizedPattern.endsWith('/');
  if (isDirPattern) {
    normalizedPattern = normalizedPattern.slice(0, -1);
  }

  // Convert to regex
  const regexStr = gitignorePatternToRegex(normalizedPattern);

  if (isDirPattern) {
    // Directory pattern: match any file whose path starts with the pattern
    // e.g., "src/legacy/" matches "src/legacy/old.ts" and "src/legacy/sub/file.ts"
    const dirRegex = new RegExp(`^${regexStr}/`, 'i');
    return dirRegex.test(normalizedPath) || normalizedPath === normalizedPattern;
  }

  // Check if pattern contains ** - match as prefix
  if (normalizedPattern.includes('**')) {
    const regex = new RegExp(`^${regexStr}$`, 'i');
    return regex.test(normalizedPath);
  }

  const regex = new RegExp(`^${regexStr}$`, 'i');
  return regex.test(normalizedPath);
}

function gitignorePatternToRegex(pattern: string): string {
  let result = '';
  let i = 0;

  while (i < pattern.length) {
    const char = pattern[i];

    if (char === '*') {
      if (pattern[i + 1] === '*') {
        // ** matches everything including /
        result += '.*';
        i += 2;
        // Skip optional trailing /
        if (pattern[i] === '/') i++;
      } else {
        // * matches everything except /
        result += '[^/]*';
        i++;
      }
    } else if (char === '?') {
      result += '[^/]';
      i++;
    } else if (char === '.') {
      result += '\\.';
      i++;
    } else if (char === '[') {
      // Character class - pass through
      let bracket = '[';
      i++;
      while (i < pattern.length && pattern[i] !== ']') {
        bracket += pattern[i];
        i++;
      }
      if (i < pattern.length) {
        bracket += ']';
        i++;
      }
      result += bracket;
    } else {
      result += escapeRegexChar(char);
      i++;
    }
  }

  return result;
}

function escapeRegexChar(char: string): string {
  const special = /[.*+?^${}()|[\]\\]/;
  if (special.test(char)) {
    return `\\${char}`;
  }
  return char;
}

// =============================================================================
// Apply Ignore to Dead Code Items
// =============================================================================

export interface IgnorableItem {
  name: string;
  file: string;
  startLine: number;
  endLine: number;
}

/**
 * Filter out ignored items based on ignore manager rules.
 * Returns only items that are NOT ignored.
 */
export function filterIgnoredItems<T extends IgnorableItem>(
  items: T[],
  ignoreManager: IgnoreManager
): T[] {
  return items.filter((item) => {
    // Check file-level ignore
    if (ignoreManager.isFileIgnored(item.file)) {
      return false;
    }

    // Check symbol-level ignore
    if (ignoreManager.isSymbolIgnored(item.name, item.file)) {
      return false;
    }

    // Check line-level ignore (any line in the item's range)
    for (let line = item.startLine; line <= item.endLine; line++) {
      if (ignoreManager.isLineIgnored(item.file, line)) {
        return false;
      }
    }

    return true;
  });
}
