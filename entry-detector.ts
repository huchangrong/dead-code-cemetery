import { existsSync, readFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { SupportedLanguage } from './language-detector.js';

export interface EntryFileInfo {
  files: string[];
  sources: string[];  // where the entry info came from (e.g., "package.json main", "convention: index.ts")
}

interface PackageJson {
  main?: string;
  module?: string;
  exports?: string | Record<string, string | { import?: string; require?: string }>;
  bin?: string | Record<string, string>;
  scripts?: Record<string, string>;
}

interface PyProjectToml {
  project?: {
    scripts?: Record<string, string>;
  };
}

/**
 * Detect entry files for a project based on configuration and conventions.
 */
export function detectEntryFiles(
  projectPath: string,
  languages: SupportedLanguage[]
): EntryFileInfo {
  const files: string[] = [];
  const sources: string[] = [];

  // Detect from package.json (JS/TS)
  if (languages.includes('javascript') || languages.includes('typescript')) {
    const jsEntries = detectJsTsEntryFiles(projectPath);
    files.push(...jsEntries.files);
    sources.push(...jsEntries.sources);
  }

  // Detect from Python config
  if (languages.includes('python')) {
    const pyEntries = detectPythonEntryFiles(projectPath);
    files.push(...pyEntries.files);
    sources.push(...pyEntries.sources);
  }

  // Detect from Go config
  if (languages.includes('go')) {
    const goEntries = detectGoEntryFiles(projectPath);
    files.push(...goEntries.files);
    sources.push(...goEntries.sources);
  }

  // Detect from Rust config
  if (languages.includes('rust')) {
    const rustEntries = detectRustEntryFiles(projectPath);
    files.push(...rustEntries.files);
    sources.push(...rustEntries.sources);
  }

  // Convention-based detection as fallback
  const conventionEntries = detectConventionEntries(projectPath, languages);
  for (const file of conventionEntries.files) {
    if (!files.includes(file)) {
      files.push(file);
      sources.push(conventionEntries.sources[conventionEntries.files.indexOf(file)]);
    }
  }

  return { files: [...new Set(files)], sources };
}

function detectJsTsEntryFiles(projectPath: string): EntryFileInfo {
  const files: string[] = [];
  const sources: string[] = [];

  const packageJsonPath = join(projectPath, 'package.json');
  if (!existsSync(packageJsonPath)) return { files, sources };

  try {
    const content = readFileSync(packageJsonPath, 'utf-8');
    const pkg = JSON.parse(content) as PackageJson;

    // main field
    if (pkg.main) {
      const mainPath = resolveWithExtensions(projectPath, pkg.main);
      if (mainPath) {
        files.push(mainPath);
        sources.push('package.json main');
      }
    }

    // module field
    if (pkg.module) {
      const modulePath = resolveWithExtensions(projectPath, pkg.module);
      if (modulePath) {
        files.push(modulePath);
        sources.push('package.json module');
      }
    }

    // exports field
    if (pkg.exports) {
      const exportPaths = extractExportPaths(pkg.exports);
      for (const exportPath of exportPaths) {
        const resolved = resolveWithExtensions(projectPath, exportPath);
        if (resolved) {
          files.push(resolved);
          sources.push('package.json exports');
        }
      }
    }

    // bin field
    if (pkg.bin) {
      const binPaths = typeof pkg.bin === 'string' ? [pkg.bin] : Object.values(pkg.bin);
      for (const binPath of binPaths) {
        const resolved = resolveWithExtensions(projectPath, binPath);
        if (resolved) {
          files.push(resolved);
          sources.push('package.json bin');
        }
      }
    }
  } catch {
    // ignore parse errors
  }

  return { files, sources };
}

function extractExportPaths(exports: string | Record<string, string | { import?: string; require?: string }>): string[] {
  const paths: string[] = [];

  if (typeof exports === 'string') {
    paths.push(exports);
    return paths;
  }

  for (const value of Object.values(exports)) {
    if (typeof value === 'string') {
      paths.push(value);
    } else if (typeof value === 'object') {
      if (value.import) paths.push(value.import);
      if (value.require) paths.push(value.require);
    }
  }

  return paths;
}

function resolveWithExtensions(basePath: string, relativePath: string): string | null {
  const cleanPath = relativePath.replace(/^\.\//, '');

  // Try exact path
  const exactPath = join(basePath, cleanPath);
  if (existsSync(exactPath)) return exactPath;

  // Try with common extensions
  const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];
  for (const ext of extensions) {
    const withExt = join(basePath, cleanPath + ext);
    if (existsSync(withExt)) return withExt;
  }

  // Try as directory with index file
  for (const ext of extensions) {
    const indexInDir = join(basePath, cleanPath, `index${ext}`);
    if (existsSync(indexInDir)) return indexInDir;
  }

  return null;
}

function detectPythonEntryFiles(projectPath: string): EntryFileInfo {
  const files: string[] = [];
  const sources: string[] = [];

  // Check pyproject.toml for scripts
  const pyprojectPath = join(projectPath, 'pyproject.toml');
  if (existsSync(pyprojectPath)) {
    try {
      const content = readFileSync(pyprojectPath, 'utf-8');
      // Simple TOML parsing for scripts section
      const scriptMatch = content.match(/\[project\.scripts\]\s*\n((?:\s*\w+\s*=\s*"[^"]+"\s*\n)*)/);
      if (scriptMatch) {
        const scriptLines = scriptMatch[1].trim().split('\n');
        for (const line of scriptLines) {
          const valueMatch = line.match(/=\s*"([^"]+)"/);
          if (valueMatch) {
            const entryPoint = valueMatch[1];
            // entry_point format: "module:function"
            const modulePath = entryPoint.split(':')[0].replace(/\./g, '/') + '.py';
            const fullPath = join(projectPath, modulePath);
            if (existsSync(fullPath)) {
              files.push(fullPath);
              sources.push('pyproject.toml scripts');
            }
          }
        }
      }
    } catch {
      // ignore parse errors
    }
  }

  // Check setup.py for entry_points
  const setupPyPath = join(projectPath, 'setup.py');
  if (existsSync(setupPyPath)) {
    try {
      const content = readFileSync(setupPyPath, 'utf-8');
      if (content.includes('entry_points') || content.includes('console_scripts')) {
        sources.push('setup.py entry_points (detected)');
      }
    } catch {
      // ignore
    }
  }

  return { files, sources };
}

function detectGoEntryFiles(projectPath: string): EntryFileInfo {
  const files: string[] = [];
  const sources: string[] = [];

  // Go main entry is typically in main.go or cmd/ directory
  const mainGoPath = join(projectPath, 'main.go');
  if (existsSync(mainGoPath)) {
    files.push(mainGoPath);
    sources.push('convention: main.go');
  }

  // Check cmd/ directory
  const cmdDir = join(projectPath, 'cmd');
  if (existsSync(cmdDir)) {
    try {
      const entries = require('node:fs').readdirSync(cmdDir);
      for (const entry of entries) {
        const mainInCmd = join(cmdDir, entry, 'main.go');
        if (existsSync(mainInCmd)) {
          files.push(mainInCmd);
          sources.push('convention: cmd/*/main.go');
        }
      }
    } catch {
      // ignore
    }
  }

  return { files, sources };
}

function detectRustEntryFiles(projectPath: string): EntryFileInfo {
  const files: string[] = [];
  const sources: string[] = [];

  // Rust main entry is src/main.rs or src/lib.rs
  const mainRsPath = join(projectPath, 'src', 'main.rs');
  if (existsSync(mainRsPath)) {
    files.push(mainRsPath);
    sources.push('convention: src/main.rs');
  }

  const libRsPath = join(projectPath, 'src', 'lib.rs');
  if (existsSync(libRsPath)) {
    files.push(libRsPath);
    sources.push('convention: src/lib.rs');
  }

  // Check Cargo.toml for [[bin]] entries
  const cargoPath = join(projectPath, 'Cargo.toml');
  if (existsSync(cargoPath)) {
    try {
      const content = readFileSync(cargoPath, 'utf-8');
      const binMatches = content.matchAll(/\[\[bin\]\]\s*\n(?:.*\n)*?path\s*=\s*"([^"]+)"/g);
      for (const match of binMatches) {
        const binPath = join(projectPath, match[1]);
        if (existsSync(binPath)) {
          files.push(binPath);
          sources.push('Cargo.toml [[bin]]');
        }
      }
    } catch {
      // ignore
    }
  }

  return { files, sources };
}

function detectConventionEntries(
  projectPath: string,
  languages: SupportedLanguage[]
): EntryFileInfo {
  const files: string[] = [];
  const sources: string[] = [];

  const conventionFiles: Record<SupportedLanguage, string[]> = {
    javascript: ['index.js', 'index.jsx', 'main.js', 'src/index.js', 'src/index.jsx', 'src/main.js'],
    typescript: ['index.ts', 'index.tsx', 'main.ts', 'src/index.ts', 'src/index.tsx', 'src/main.ts'],
    python: ['main.py', 'app.py', '__main__.py', 'src/main.py', 'src/app.py'],
    go: ['main.go', 'cmd/main.go'],
    rust: ['src/main.rs', 'src/lib.rs'],
    java: ['src/main/java/**/Main.java', 'src/main/java/**/Application.java'],
    csharp: ['Program.cs', 'src/Program.cs'],
    kotlin: ['src/main/kotlin/**/Main.kt'],
    swift: ['Sources/**/main.swift', 'Sources/**/App.swift'],
  };

  for (const lang of languages) {
    const candidates = conventionFiles[lang] || [];
    for (const candidate of candidates) {
      const fullPath = join(projectPath, candidate);
      if (existsSync(fullPath)) {
        files.push(fullPath);
        sources.push(`convention: ${candidate}`);
      }
    }
  }

  return { files, sources };
}

/**
 * Check if a file is an entry file for the project.
 */
export function isEntryFile(
  filePath: string,
  entryFiles: string[]
): boolean {
  return entryFiles.includes(filePath);
}
