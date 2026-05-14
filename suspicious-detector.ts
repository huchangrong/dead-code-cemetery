import { readFileSync } from 'node:fs';
import { DeadCodeItem } from './js-ts-scanner.js';

export type SuspiciousReason = 'dynamic_call' | 'dynamic_import' | 'global_registration';

/**
 * Analyze dead code items and mark suspected ones that might still be dynamically referenced.
 * Modifies items in-place, updating confidence and confidenceReason for suspected items.
 */
export function markSuspiciousDeadCode(
  items: DeadCodeItem[],
  projectPath: string,
  allFiles: Map<string, string>
): void {
  for (const item of items) {
    // Only analyze high-confidence items
    if (item.confidence !== 'high') continue;

    const content = allFiles.get(item.file) || '';
    if (!content) continue;

    const reason = analyzeSuspiciousPattern(item, content, allFiles);
    if (reason) {
      item.confidence = 'medium';
      item.confidenceReason = reason;
    }
  }
}

function analyzeSuspiciousPattern(
  item: DeadCodeItem,
  fileContent: string,
  allFiles: Map<string, string>
): SuspiciousReason | null {
  const name = item.name;

  // Check for dynamic call patterns (function name in string literals)
  if (isDynamicCall(name, allFiles)) {
    return 'dynamic_call';
  }

  // Check for dynamic import patterns
  if (isDynamicImport(name, fileContent, allFiles)) {
    return 'dynamic_import';
  }

  // Check for global registration patterns
  if (isGlobalRegistration(name, fileContent, allFiles)) {
    return 'global_registration';
  }

  return null;
}

/**
 * Check if a symbol name appears in string literals across the project.
 * This indicates the symbol might be called dynamically (e.g., via reflection, event handlers).
 */
function isDynamicCall(name: string, allFiles: Map<string, string>): boolean {
  // Patterns that indicate dynamic calling
  const dynamicPatterns = [
    // String literal containing the symbol name
    new RegExp(`['"\`]${escapeRegex(name)}['"\`]`, 'g'),
    // Object property access with string key
    new RegExp(`\\[['"\`]${escapeRegex(name)}['"\`]\\]`, 'g'),
    // Function call with string argument matching name
    new RegExp(`(?:call|apply|dispatch|emit|trigger|fire|publish|broadcast)\\s*\\(\\s*['"\`]${escapeRegex(name)}['"\`]`, 'g'),
    // Event handler registration
    new RegExp(`(?:on|addEventListener|addListener|off|removeEventListener|removeListener)\\s*\\(\\s*['"\`]${escapeRegex(name)}['"\`]`, 'g'),
  ];

  for (const [, content] of allFiles) {
    for (const pattern of dynamicPatterns) {
      if (pattern.test(content)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Check if a symbol is referenced via dynamic import patterns.
 */
function isDynamicImport(name: string, fileContent: string, allFiles:Map<string, string>): boolean {
  // Dynamic import patterns
  const dynamicImportPatterns = [
    // import(`./path/${name}`)
    new RegExp(`import\\s*\\(\\s*['"\`].*\\$\\{.*${escapeRegex(name)}.*\\}.*['"\`]\\s*\\)`, 'g'),
    // require(`./path/${name}`)
    new RegExp(`require\\s*\\(\\s*['"\`].*\\$\\{.*${escapeRegex(name)}.*\\}.*['"\`]\\s*\\)`, 'g'),
    // import('./module').then(m => m[name])
    new RegExp(`import\\s*\\(.*\\)\\.then\\s*\\(.*\\[['"\`]${escapeRegex(name)}['"\`]\\]`, 'g'),
  ];

  for (const [, content] of allFiles) {
    for (const pattern of dynamicImportPatterns) {
      if (pattern.test(content)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Check if a symbol is registered to a global object or map.
 */
function isGlobalRegistration(name: string, fileContent: string, allFiles: Map<string, string>): boolean {
  // Global registration patterns
  const registrationPatterns = [
    // window.name = ...
    new RegExp(`window\\.${escapeRegex(name)}\\s*=`, 'g'),
    // global.name = ...
    new RegExp(`global\\.${escapeRegex(name)}\\s*=`, 'g'),
    // globalThis.name = ...
    new RegExp(`globalThis\\.${escapeRegex(name)}\\s*=`, 'g'),
    // module.exports[name] = ...
    new RegExp(`module\\.exports\\[${escapeRegex(name)}\\]\\s*=`, 'g'),
    // exports.name = ...
    new RegExp(`exports\\.${escapeRegex(name)}\\s*=`, 'g'),
    // registry[name] = ...
    new RegExp(`(?:registry|handlers|plugins|middleware|services|controllers|routes)\\[['"\`]${escapeRegex(name)}['"\`]\\]\\s*=`, 'g'),
    // registry.set(name, ...)
    new RegExp(`(?:registry|handlers|plugins|middleware|services|controllers|routes)\\.set\\s*\\(\\s*['"\`]${escapeRegex(name)}['"\`]`, 'g'),
    // Vue.component(name, ...)
    new RegExp(`Vue\\.component\\s*\\(\\s*['"\`]${escapeRegex(name)}['"\`]`, 'g'),
    // app.component(name, ...)
    new RegExp(`app\\.component\\s*\\(\\s*['"\`]${escapeRegex(name)}['"\`]`, 'g'),
    // React.memo(name)
    new RegExp(`React\\.memo\\s*\\(\\s*${escapeRegex(name)}`, 'g'),
    // registerComponent(name, ...)
    new RegExp(`register(?:Component|Service|Controller|Route|Plugin|Handler)\\s*\\(\\s*['"\`]${escapeRegex(name)}['"\`]`, 'g'),
  ];

  for (const [, content] of allFiles) {
    for (const pattern of registrationPatterns) {
      if (pattern.test(content)) {
        return true;
      }
    }
  }

  return false;
}

function escapeRegex(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
