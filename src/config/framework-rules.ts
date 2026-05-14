import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// =============================================================================
// Types (SubTask 18.1)
// =============================================================================

export interface SuspiciousPatternRule {
  pattern: string; // regex source string
  flags?: string;
  reason: string;
}

export interface FrameworkRules {
  entryFiles?: string[];
  excludePatterns?: string[];
  suspiciousPatterns?: SuspiciousPatternRule[];
  decoratorWhitelist?: string[];
}

export interface ResolvedFrameworkRules {
  entryFiles: string[];
  excludePatterns: string[];
  suspiciousPatterns: { regex: RegExp; reason: string }[];
  decoratorWhitelist: string[];
}

// =============================================================================
// Built-in Preset Rules (SubTask 18.6)
// =============================================================================

const PRESETS: Record<string, FrameworkRules> = {
  nextjs: {
    entryFiles: [
      'src/pages/**/*.tsx',
      'src/pages/**/*.ts',
      'src/app/**/*.tsx',
      'src/app/**/*.ts',
      'pages/**/*.tsx',
      'pages/**/*.ts',
      'app/**/*.tsx',
      'app/**/*.ts',
      'src/middleware.ts',
      'middleware.ts',
    ],
    excludePatterns: [
      '**/.next/**',
      '**/next-env.d.ts',
    ],
    suspiciousPatterns: [
      { pattern: '^getServerSideProps$', reason: 'nextjs_ssr' },
      { pattern: '^getStaticProps$', reason: 'nextjs_ssg' },
      { pattern: '^getStaticPaths$', reason: 'nextjs_ssg' },
      { pattern: '^use[A-Z]', reason: 'react_hook' },
    ],
    decoratorWhitelist: [],
  },

  nestjs: {
    entryFiles: [
      'src/main.ts',
    ],
    excludePatterns: [],
    suspiciousPatterns: [],
    decoratorWhitelist: [
      '@Injectable',
      '@Controller',
      '@Module',
      '@Inject',
      '@Optional',
      '@Catch',
      '@UseGuards',
      '@UseInterceptors',
      '@UsePipes',
      '@UseFilters',
      '@Cron',
      '@Interval',
      '@Timeout',
    ],
  },

  angular: {
    entryFiles: [
      'src/main.ts',
      'src/app/app.module.ts',
    ],
    excludePatterns: [
      '**/.angular/**',
    ],
    suspiciousPatterns: [
      { pattern: '^ngOnInit$', reason: 'angular_lifecycle' },
      { pattern: '^ngOnChanges$', reason: 'angular_lifecycle' },
      { pattern: '^ngOnDestroy$', reason: 'angular_lifecycle' },
      { pattern: '^use[A-Z]', reason: 'react_hook' },
    ],
    decoratorWhitelist: [
      '@Injectable',
      '@Component',
      '@Directive',
      '@Pipe',
      '@NgModule',
      '@Input',
      '@Output',
      '@ViewChild',
      '@ContentChild',
      '@HostListener',
    ],
  },

  vue: {
    entryFiles: [
      'src/main.ts',
      'src/main.js',
      'src/App.vue',
    ],
    excludePatterns: [],
    suspiciousPatterns: [
      { pattern: '^on[A-Z]', reason: 'vue_lifecycle' },
      { pattern: '^use[A-Z]', reason: 'vue_composable' },
    ],
    decoratorWhitelist: [],
  },

  react: {
    entryFiles: [
      'src/index.tsx',
      'src/index.ts',
      'src/index.js',
      'src/App.tsx',
      'src/App.ts',
      'src/App.js',
    ],
    excludePatterns: [],
    suspiciousPatterns: [
      { pattern: '^use[A-Z]', reason: 'react_hook' },
      { pattern: '^getServerSideProps$', reason: 'nextjs_ssr' },
      { pattern: '^getStaticProps$', reason: 'nextjs_ssg' },
    ],
    decoratorWhitelist: [],
  },

  express: {
    entryFiles: [
      'src/server.ts',
      'src/server.js',
      'src/app.ts',
      'src/app.js',
      'server.ts',
      'server.js',
      'app.ts',
      'app.js',
      'index.ts',
      'index.js',
    ],
    excludePatterns: [],
    suspiciousPatterns: [],
    decoratorWhitelist: [],
  },

  fastapi: {
    entryFiles: [
      'main.py',
      'app/main.py',
      'app.py',
    ],
    excludePatterns: [],
    suspiciousPatterns: [],
    decoratorWhitelist: [
      '@app.route',
      '@app.get',
      '@app.post',
      '@app.put',
      '@app.delete',
      '@app.patch',
      '@router.get',
      '@router.post',
      '@router.put',
      '@router.delete',
      '@router.patch',
    ],
  },

  django: {
    entryFiles: [
      'manage.py',
      'wsgi.py',
      'asgi.py',
    ],
    excludePatterns: [
      '**/migrations/**',
    ],
    suspiciousPatterns: [],
    decoratorWhitelist: [],
  },

  'spring-boot': {
    entryFiles: [
      'src/main/java/**/*Application.java',
      'src/main/java/**/*Application.kt',
    ],
    excludePatterns: [],
    suspiciousPatterns: [],
    decoratorWhitelist: [
      '@SpringBootApplication',
      '@RestController',
      '@Controller',
      '@Service',
      '@Repository',
      '@Component',
      '@Configuration',
      '@Bean',
      '@Autowired',
      '@Inject',
      '@Entity',
      '@Table',
      '@Column',
      '@RequestMapping',
      '@GetMapping',
      '@PostMapping',
      '@PutMapping',
      '@DeleteMapping',
      '@PatchMapping',
    ],
  },
};

export const VALID_PRESETS = Object.keys(PRESETS);

// =============================================================================
// Comment Stripping (safe for strings containing /**/)
// =============================================================================

function stripComments(code: string): string {
  let result = '';
  let i = 0;
  const len = code.length;

  while (i < len) {
    // Skip single-line comments
    if (code[i] === '/' && code[i + 1] === '/') {
      // Skip until end of line
      while (i < len && code[i] !== '\n') i++;
      continue;
    }

    // Skip block comments
    if (code[i] === '/' && code[i + 1] === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2; // skip */
      continue;
    }

    // Skip single-quoted strings
    if (code[i] === "'") {
      result += code[i++];
      while (i < len && code[i] !== "'") {
        if (code[i] === '\\') { result += code[i++]; } // skip escape
        if (i < len) result += code[i++];
      }
      if (i < len) result += code[i++]; // closing quote
      continue;
    }

    // Skip double-quoted strings
    if (code[i] === '"') {
      result += code[i++];
      while (i < len && code[i] !== '"') {
        if (code[i] === '\\') { result += code[i++]; }
        if (i < len) result += code[i++];
      }
      if (i < len) result += code[i++];
      continue;
    }

    // Skip template literals
    if (code[i] === '`') {
      result += code[i++];
      while (i < len && code[i] !== '`') {
        if (code[i] === '\\') { result += code[i++]; }
        if (i < len) result += code[i++];
      }
      if (i < len) result += code[i++];
      continue;
    }

    result += code[i++];
  }

  return result;
}

// =============================================================================
// Rules File Loading (SubTask 18.1)
// =============================================================================

const RULES_FILE_NAME = '.deadcode-rules.js';

export function loadFrameworkRules(projectPath: string): ResolvedFrameworkRules {
  const rulesFilePath = join(projectPath, RULES_FILE_NAME);
  const empty: ResolvedFrameworkRules = {
    entryFiles: [],
    excludePatterns: [],
    suspiciousPatterns: [],
    decoratorWhitelist: [],
  };

  if (!existsSync(rulesFilePath)) {
    return empty;
  }

  try {
    const content = readFileSync(rulesFilePath, 'utf-8');

    // Parse the rules file safely - extract the module.exports object
    const rules = parseRulesFile(content, rulesFilePath);
    if (!rules) {
      return empty;
    }

    return resolveRules(rules);
  } catch (error) {
    console.warn(`[警告] 加载框架规则文件失败: ${error}`);
    return empty;
  }
}

function parseRulesFile(content: string, filePath: string): FrameworkRules | null {
  // Strip comments (but not inside strings)
  const stripped = stripComments(content);

  // Try to find module.exports = { ... } pattern
  const exportMatch = stripped.match(/module\.exports\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
  if (!exportMatch) {
    // Try export default { ... }
    const defaultMatch = stripped.match(/export\s+default\s+(\{[\s\S]*\})\s*;?\s*$/);
    if (!defaultMatch) {
      console.warn(`[警告] 规则文件格式错误: ${filePath} - 未找到 module.exports 或 export default`);
      return null;
    }
    return safeParseObjectLiteral(defaultMatch[1], filePath);
  }

  return safeParseObjectLiteral(exportMatch[1], filePath);
}

function safeParseObjectLiteral(objStr: string, filePath: string): FrameworkRules | null {
  try {
    // Sanitize: block dangerous patterns
    if (/\b(require|import|eval|Function|process|globalThis|global|fs|child_process|exec|spawn)\b/.test(objStr)) {
      console.warn(`[警告] 规则文件包含不允许的关键词: ${filePath}`);
      return null;
    }

    // Use Function constructor for controlled evaluation
    const fn = new Function(`return (${objStr})`);
    const result = fn();

    if (typeof result !== 'object' || result === null || Array.isArray(result)) {
      console.warn(`[警告] 规则文件格式错误: ${filePath} - 顶层必须是对象`);
      return null;
    }

    return validateRules(result, filePath);
  } catch (error) {
    console.warn(`[警告] 规则文件解析失败: ${filePath} - ${error}`);
    return null;
  }
}

function validateRules(raw: Record<string, unknown>, filePath: string): FrameworkRules {
  const rules: FrameworkRules = {};

  // Validate entryFiles
  if (raw.entryFiles !== undefined) {
    if (!Array.isArray(raw.entryFiles) || !raw.entryFiles.every((e: unknown) => typeof e === 'string')) {
      console.warn(`[警告] ${filePath}: entryFiles 必须是字符串数组`);
    } else {
      rules.entryFiles = raw.entryFiles;
    }
  }

  // Validate excludePatterns
  if (raw.excludePatterns !== undefined) {
    if (!Array.isArray(raw.excludePatterns) || !raw.excludePatterns.every((e: unknown) => typeof e === 'string')) {
      console.warn(`[警告] ${filePath}: excludePatterns 必须是字符串数组`);
    } else {
      rules.excludePatterns = raw.excludePatterns;
    }
  }

  // Validate suspiciousPatterns
  if (raw.suspiciousPatterns !== undefined) {
    if (!Array.isArray(raw.suspiciousPatterns)) {
      console.warn(`[警告] ${filePath}: suspiciousPatterns 必须是数组`);
    } else {
      const valid: SuspiciousPatternRule[] = [];
      for (const item of raw.suspiciousPatterns) {
        if (typeof item === 'object' && item !== null && typeof (item as SuspiciousPatternRule).pattern === 'string' && typeof (item as SuspiciousPatternRule).reason === 'string') {
          // Validate that pattern is a valid regex
          try {
            new RegExp((item as SuspiciousPatternRule).pattern, (item as SuspiciousPatternRule).flags);
            valid.push(item as SuspiciousPatternRule);
          } catch {
            console.warn(`[警告] ${filePath}: 无效的正则表达式: ${(item as SuspiciousPatternRule).pattern}`);
          }
        } else {
          console.warn(`[警告] ${filePath}: suspiciousPatterns 项格式错误，需要 { pattern, reason }`);
        }
      }
      rules.suspiciousPatterns = valid;
    }
  }

  // Validate decoratorWhitelist
  if (raw.decoratorWhitelist !== undefined) {
    if (!Array.isArray(raw.decoratorWhitelist) || !raw.decoratorWhitelist.every((e: unknown) => typeof e === 'string')) {
      console.warn(`[警告] ${filePath}: decoratorWhitelist 必须是字符串数组`);
    } else {
      rules.decoratorWhitelist = raw.decoratorWhitelist;
    }
  }

  return rules;
}

// =============================================================================
// Rules Resolution (SubTask 18.2-18.5)
// =============================================================================

export function resolveRules(rules: FrameworkRules): ResolvedFrameworkRules {
  const result: ResolvedFrameworkRules = {
    entryFiles: [],
    excludePatterns: [],
    suspiciousPatterns: [],
    decoratorWhitelist: [],
  };

  // 18.2: Custom entry files
  if (rules.entryFiles) {
    result.entryFiles = rules.entryFiles.map((p) => normalizePattern(p));
  }

  // 18.3: Custom exclude patterns
  if (rules.excludePatterns) {
    result.excludePatterns = rules.excludePatterns.map((p) => normalizePattern(p));
  }

  // 18.4: Custom suspicious patterns
  if (rules.suspiciousPatterns) {
    for (const rule of rules.suspiciousPatterns) {
      try {
        result.suspiciousPatterns.push({
          regex: new RegExp(rule.pattern, rule.flags || ''),
          reason: rule.reason,
        });
      } catch {
        // skip invalid patterns (already warned during validation)
      }
    }
  }

  // 18.5: Decorator whitelist
  if (rules.decoratorWhitelist) {
    result.decoratorWhitelist = [...rules.decoratorWhitelist];
  }

  return result;
}

function normalizePattern(pattern: string): string {
  return pattern.replace(/\\/g, '/');
}

// =============================================================================
// Preset Loading (SubTask 18.6)
// =============================================================================

export function loadPreset(presetName: string): ResolvedFrameworkRules | null {
  const preset = PRESETS[presetName];
  if (!preset) {
    return null;
  }
  return resolveRules(preset);
}

export function loadMergedRules(
  projectPath: string,
  presetName?: string
): ResolvedFrameworkRules {
  const empty: ResolvedFrameworkRules = {
    entryFiles: [],
    excludePatterns: [],
    suspiciousPatterns: [],
    decoratorWhitelist: [],
  };

  // Load preset first (lower priority)
  let merged = empty;
  if (presetName) {
    const preset = loadPreset(presetName);
    if (preset) {
      merged = preset;
    } else {
      console.warn(`[警告] 未知的预设: ${presetName}，可用预设: ${VALID_PRESETS.join(', ')}`);
    }
  }

  // Load user rules (higher priority, merged on top)
  const userRules = loadFrameworkRules(projectPath);

  return {
    entryFiles: [...merged.entryFiles, ...userRules.entryFiles],
    excludePatterns: [...merged.excludePatterns, ...userRules.excludePatterns],
    suspiciousPatterns: [...merged.suspiciousPatterns, ...userRules.suspiciousPatterns],
    decoratorWhitelist: [...merged.decoratorWhitelist, ...userRules.decoratorWhitelist],
  };
}

// =============================================================================
// Integration Helpers
// =============================================================================

/**
 * Check if a decorator/annotation should be excluded from dead code detection
 * based on the decorator whitelist.
 */
export function isDecoratorWhitelisted(
  decoratorName: string,
  whitelist: string[]
): boolean {
  // Normalize: remove leading @ for comparison
  const normalized = decoratorName.startsWith('@') ? decoratorName : `@${decoratorName}`;
  return whitelist.some((w) => {
    const wNorm = w.startsWith('@') ? w : `@${w}`;
    return wNorm === normalized;
  });
}

/**
 * Check if a symbol name matches any suspicious pattern from framework rules.
 * Returns the reason if matched, null otherwise.
 */
export function matchesSuspiciousPattern(
  symbolName: string,
  patterns: { regex: RegExp; reason: string }[]
): string | null {
  for (const { regex, reason } of patterns) {
    regex.lastIndex = 0;
    if (regex.test(symbolName)) {
      return reason;
    }
  }
  return null;
}

/**
 * Check if a file path matches any of the framework exclude patterns.
 */
export function matchesExcludePattern(
  relativePath: string,
  patterns: string[]
): boolean {
  const normalized = relativePath.replace(/\\/g, '/');
  for (const pattern of patterns) {
    if (matchGlob(normalized, pattern)) {
      return true;
    }
  }
  return false;
}

/**
 * Simple glob matching for exclude patterns.
 * Supports ** for directory matching and * for single segment matching.
 */
function matchGlob(path: string, pattern: string): boolean {
  // Convert glob pattern to regex
  let regexStr = '';
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      // ** matches everything including /
      // If followed by /, make the / optional (so ** at start matches root-level too)
      if (pattern[i + 2] === '/') {
        regexStr += '(?:.*/)?';
        i += 3; // skip **/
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

  const regex = new RegExp(`^${regexStr}$`, 'i');
  return regex.test(path);
}
