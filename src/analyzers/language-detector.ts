import { existsSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';

export type SupportedLanguage = 'javascript' | 'typescript' | 'python' | 'go' | 'rust' | 'java' | 'csharp' | 'kotlin' | 'swift';

export interface LanguageDetectionResult {
  languages: SupportedLanguage[];
  configFiles: string[];
  isMonorepo: boolean;
  monorepoType?: 'pnpm' | 'lerna' | 'npm' | 'yarn';
  packages?: string[];
}

interface PackageJson {
  main?: string;
  bin?: string | Record<string, string>;
  workspaces?: string[] | { packages: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const LANGUAGE_CONFIG_MAP: Record<string, SupportedLanguage[]> = {
  'package.json': ['javascript', 'typescript'],
  'tsconfig.json': ['typescript'],
  'requirements.txt': ['python'],
  'pyproject.toml': ['python'],
  'setup.py': ['python'],
  'setup.cfg': ['python'],
  'go.mod': ['go'],
  'Cargo.toml': ['rust'],
  'pom.xml': ['java'],
  'build.gradle': ['java'],
  'build.gradle.kts': ['java', 'kotlin'],
  'Package.swift': ['swift'],
};

const MONOREPO_CONFIGS = {
  'pnpm-workspace.yaml': 'pnpm',
  'lerna.json': 'lerna',
} as const;

function detectFromPackageJson(projectPath: string): SupportedLanguage[] {
  const packageJsonPath = join(projectPath, 'package.json');
  if (!existsSync(packageJsonPath)) return [];

  try {
    const content = readFileSync(packageJsonPath, 'utf-8');
    const pkg = JSON.parse(content) as PackageJson;

    const hasTypeScript =
      existsSync(join(projectPath, 'tsconfig.json')) ||
      pkg.devDependencies?.typescript !== undefined ||
      pkg.dependencies?.typescript !== undefined;

    if (hasTypeScript) {
      return ['typescript'];
    }

    return ['javascript'];
  } catch {
    return ['javascript'];
  }
}

function detectFromConfigFiles(projectPath: string): SupportedLanguage[] {
  const languages = new Set<SupportedLanguage>();

  for (const [configFile, langs] of Object.entries(LANGUAGE_CONFIG_MAP)) {
    if (existsSync(join(projectPath, configFile))) {
      for (const lang of langs) {
        languages.add(lang);
      }
    }
  }

  // C# 检测：查找 .csproj 或 .sln 文件
  try {
    const entries = require('node:fs').readdirSync(projectPath);
    if (entries.some((e: string) => e.endsWith('.csproj') || e.endsWith('.sln'))) {
      languages.add('csharp');
    }
    // Kotlin 检测：查找 .kt 文件
    if (entries.some((e: string) => e.endsWith('.kt') || e.endsWith('.kts'))) {
      languages.add('kotlin');
    }
    // Swift 检测：查找 .swift 文件或 .xcodeproj
    if (entries.some((e: string) => e.endsWith('.swift') || e.endsWith('.xcodeproj'))) {
      languages.add('swift');
    }
  } catch {
    // ignore
  }

  return Array.from(languages);
}

function detectMonorepo(projectPath: string): {
  isMonorepo: boolean;
  type?: 'pnpm' | 'lerna' | 'npm' | 'yarn';
  packages?: string[];
} {
  for (const [configFile, type] of Object.entries(MONOREPO_CONFIGS)) {
    if (existsSync(join(projectPath, configFile))) {
      return { isMonorepo: true, type };
    }
  }

  const packageJsonPath = join(projectPath, 'package.json');
  if (existsSync(packageJsonPath)) {
    try {
      const content = readFileSync(packageJsonPath, 'utf-8');
      const pkg = JSON.parse(content) as PackageJson;

      if (pkg.workspaces) {
        const patterns = Array.isArray(pkg.workspaces)
          ? pkg.workspaces
          : pkg.workspaces.packages;

        if (patterns && patterns.length > 0) {
          return { isMonorepo: true, type: 'npm', packages: patterns };
        }
      }
    } catch {
      // ignore parse errors
    }
  }

  return { isMonorepo: false };
}

export function detectLanguages(projectPath: string): LanguageDetectionResult {
  const configLanguages = detectFromConfigFiles(projectPath);
  const packageJsonLanguages = detectFromPackageJson(projectPath);

  const allLanguages = new Set<SupportedLanguage>([
    ...configLanguages,
    ...packageJsonLanguages,
  ]);

  const languages = Array.from(allLanguages);

  const configFiles: string[] = [];
  for (const configFile of Object.keys(LANGUAGE_CONFIG_MAP)) {
    if (existsSync(join(projectPath, configFile))) {
      configFiles.push(configFile);
    }
  }

  const monorepo = detectMonorepo(projectPath);

  return {
    languages,
    configFiles,
    isMonorepo: monorepo.isMonorepo,
    monorepoType: monorepo.type,
    packages: monorepo.packages,
  };
}

export function getFileExtension(filePath: string): string {
  const name = basename(filePath);
  const lastDot = name.lastIndexOf('.');
  return lastDot === -1 ? '' : name.slice(lastDot);
}

export function getLanguageForFile(
  filePath: string,
  detectedLanguages: SupportedLanguage[]
): SupportedLanguage | null {
  const ext = getFileExtension(filePath);

  const extensionLanguageMap: Record<string, SupportedLanguage> = {
    '.js': 'javascript',
    '.jsx': 'javascript',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.ts': 'typescript',
    '.tsx': 'typescript',
    '.mts': 'typescript',
    '.cts': 'typescript',
    '.d.ts': 'typescript',
    '.py': 'python',
    '.pyi': 'python',
    '.go': 'go',
    '.rs': 'rust',
    '.java': 'java',
    '.cs': 'csharp',
    '.kt': 'kotlin',
    '.kts': 'kotlin',
    '.swift': 'swift',
  };

  if (ext === '.ts' || filePath.endsWith('.d.ts')) {
    if (detectedLanguages.includes('typescript')) {
      return 'typescript';
    }
  }

  const language = extensionLanguageMap[ext];

  if (language && detectedLanguages.includes(language)) {
    return language;
  }

  return null;
}

export function isSourceFile(filePath: string): boolean {
  const sourceExtensions = new Set([
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.ts',
    '.tsx',
    '.mts',
    '.cts',
    '.d.ts',
    '.py',
    '.pyi',
    '.go',
    '.rs',
    '.java',
    '.cs',
    '.kt',
    '.kts',
    '.swift',
  ]);

  const ext = getFileExtension(filePath);
  return sourceExtensions.has(ext);
}

export function isTestFile(filePath: string): boolean {
  const testPatterns = [
    /\.test\.[jt]sx?$/,
    /\.spec\.[jt]sx?$/,
    /_test\.py$/,
    /_test\.go$/,
    /test_[^.]+\.py$/,
    /Test\.java$/,
    /Tests\.cs$/,
    /Test\.kt$/,
    /Tests\.swift$/,
    /\/__tests__\//,
    /\/tests\//,
    /\/test\//,
  ];

  return testPatterns.some((pattern) => pattern.test(filePath));
}

export function isConfigFile(filePath: string): boolean {
  const configExtensions = new Set([
    '.json',
    '.yaml',
    '.yml',
    '.toml',
    '.ini',
    '.cfg',
    '.conf',
    '.config.js',
    '.config.ts',
    '.config.mjs',
    '.config.cjs',
  ]);

  const ext = getFileExtension(filePath);
  const name = basename(filePath);

  if (configExtensions.has(ext)) return true;

  const configNames = [
    '.eslintrc',
    '.prettierrc',
    '.babelrc',
    'tsconfig.json',
    'jsconfig.json',
    'jest.config',
    'vitest.config',
    'webpack.config',
    'vite.config',
    'rollup.config',
    '.env',
    '.env.local',
    '.env.production',
  ];

  return configNames.some((configName) => name.startsWith(configName));
}
