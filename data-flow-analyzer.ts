import { DeadCodeItem } from './js-ts-scanner.js';
import { SuspiciousReason } from './suspicious-detector.js';

/**
 * Extended suspicious reason types that include data flow analysis results.
 */
export type ExtendedSuspiciousReason =
  | SuspiciousReason
  | 'dynamic_call_resolved'
  | 'dynamic_call_unresolved'
  | 'event_handler'
  | 'callback_registered';

// ---------------------------------------------------------------------------
// 9.1  Variable value tracing — assignment chain tracking to string constants
// ---------------------------------------------------------------------------

/**
 * Regex patterns that match variable assignments where the RHS is a string
 * literal or another identifier (possibly wrapped in a template literal with
 * no interpolated expressions).
 */
function getAssignmentPatterns(name: string): RegExp[] {
  const n = escapeRe(name);
  return [
    // const/let/var x = 'value' / `value` / identifier
    new RegExp(`(?:const|let|var)\\s+${n}\\s*=\\s*([^;\\n]+)`, 'g'),
    // destructuring: { name } = ...
    new RegExp(`\\{[^}]*\\b${n}\\b[^}]*\\}\\s*=\\s*\\{[^}]*:\\s*([^,}\\n]+)`, 'g'),
    // reassignment: x = 'value'
    new RegExp(`(?<![\\w.])${n}\\s*=\\s*([^;\\n]+)`, 'g'),
    // module.exports.name = 'value'
    new RegExp(`module\\.exports\\.${n}\\s*=\\s*([^;\\n]+)`, 'g'),
  ];
}

/**
 * Extract a string constant from the RHS of an assignment.
 *
 * Returns the unquoted string value for:
 *   - single / double / back‑tick quoted literals (without interpolated exprs)
 *   - simple identifier references (another variable name)
 *
 * Returns null for anything that cannot be resolved to a compile‑time constant.
 */
function extractStringConstant(raw: string): string | null {
  const rhs = raw.trim();

  // 'literal'  or  "literal"
  const sq = rhs.match(/^'([^']*)'$/);
  if (sq) return sq[1];

  const dq = rhs.match(/^"([^"]*)"$/);
  if (dq) return dq[1];

  // `template`  — only when there are NO interpolated expressions
  const bq = rhs.match(/^`([^`]*)`$/);
  if (bq) return bq[1];

  // identifier (another variable) — no dots, no parens, no brackets
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(rhs)) return rhs;

  return null;
}

/**
 * Find a line in `content` that assigns a value to `name`.
 * Returns the RHS text (trimmed) or null if nothing matches.
 */
function findAssignmentInContent(name: string, content: string): string | null {
  for (const pattern of getAssignmentPatterns(name)) {
    pattern.lastIndex = 0;
    const m = pattern.exec(content);
    if (m) return m[1].trim();
  }
  return null;
}

/**
 * Trace a variable name through its assignment chain until a concrete string
 * literal is found.  Follows at most `maxDepth` indirections (default 5).
 *
 * Searches the current file first; if the name is not a trivial single
 * character it also searches across all files in `allFiles` (to handle
 * cross‑file imports / re‑exports).
 *
 * @returns The resolved string constant, or null if unresolvable.
 */
export function traceVariableValue(
  name: string,
  fileContent: string,
  allFiles: Map<string, string>,
  maxDepth: number = 5
): string | null {
  let current = name;
  const visited = new Set<string>();

  for (let depth = 0; depth < maxDepth; depth++) {
    if (visited.has(current)) return null; // cycle guard
    visited.add(current);

    // 1. Direct string constant
    const direct = isStringConstant(current, fileContent, allFiles);
    if (direct) return direct;

    // 2. Find assignment in current file
    let assigned = findAssignmentInContent(current, fileContent);

    // 3. Fallback: search other files (skip for trivial single‑char names)
    if (!assigned && current.length >= 2) {
      for (const [path, content] of allFiles) {
        if (content === fileContent) continue;
        assigned = findAssignmentInContent(current, content);
        if (assigned) break;
      }
    }

    if (!assigned) return null;

    const val = extractStringConstant(assigned);
    if (!val) return null; // RHS is a non‑trivial expression

    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(val)) {
      // val is another identifier — continue tracing
      current = val;
    } else {
      // val is the final string literal
      return val;
    }
  }

  return null; // max depth exceeded
}

/**
 * Check whether `name` appears directly as a string literal somewhere in the
 * codebase (the classic "dynamic call by name" pattern).
 */
function isStringConstant(
  name: string,
  fileContent: string,
  allFiles: Map<string, string>
): string | null {
  const patterns = [
    new RegExp(`'${escapeRe(name)}'`, 'g'),
    new RegExp(`"${escapeRe(name)}"`, 'g'),
    new RegExp('`' + escapeRe(name) + '`', 'g'),
  ];

  for (const p of patterns) {
    if (p.test(fileContent)) return name;
    for (const [, c] of allFiles) {
      if (c !== fileContent && p.test(c)) return name;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 9.2  Map / table tracing — track if a map is iterated and its values called
// ---------------------------------------------------------------------------

/**
 * Analyse how `mapName` is used in `fileContent`.
 *
 * Returns two flags:
 *  - `isIterated` — the map's entries / keys / values are iterated
 *  - `isCalled`   — values obtained from the map are invoked as functions
 */
export function traceMapUsage(
  mapName: string,
  fileContent: string,
  allFiles: Map<string, string>
): { isIterated: boolean; isCalled: boolean } {
  const m = escapeRe(mapName);

  const iterationPatterns: RegExp[] = [
    new RegExp(`for\\s*\\(.*\\bof\\s+Object\\.entries\\s*\\(\\s*${m}\\s*\\)`, 'g'),
    new RegExp(`for\\s*\\(.*\\bof\\s+Object\\.keys\\s*\\(\\s*${m}\\s*\\)`, 'g'),
    new RegExp(`for\\s*\\(.*\\bof\\s+Object\\.values\\s*\\(\\s*${m}\\s*\\)`, 'g'),
    new RegExp(`for\\s*\\(.*\\bof\\s+${m}\\s*\\)`, 'g'),
    new RegExp(`${m}\\.forEach\\s*\\(`, 'g'),
    new RegExp(`Object\\.entries\\s*\\(\\s*${m}\\s*\\)\\.map\\s*\\(`, 'g'),
    new RegExp(`Object\\.entries\\s*\\(\\s*${m}\\s*\\)\\.forEach\\s*\\(`, 'g'),
    new RegExp(`Object\\.keys\\s*\\(\\s*${m}\\s*\\)\\.forEach\\s*\\(`, 'g'),
    new RegExp(`Object\\.values\\s*\\(\\s*${m}\\s*\\)\\.forEach\\s*\\(`, 'g'),
    new RegExp(`\\.reduce\\s*\\(.*${m}`, 'g'),
    new RegExp(`\\.filter\\s*\\(.*${m}`, 'g'),
    new RegExp(`\\.every\\s*\\(.*${m}`, 'g'),
    new RegExp(`\\.some\\s*\\(.*${m}`, 'g'),
    new RegExp(`Array\\.from\\s*\\(\\s*${m}`, 'g'),
    new RegExp(`\\[\\.\\.\\.${m}\\]`, 'g'),
  ];

  const callPatterns: RegExp[] = [
    // map[key]() — bracket access then invocation (variable key)
    new RegExp(
      `${m}\\s*\\[\\s*[A-Za-z_$][A-Za-z0-9_$]*\\s*\\]\\s*\\(`, 'g'
    ),
    // map['literal']()
    new RegExp(
      `${m}\\s*\\[\\s*['"\`][^'"\`]*['"\`]\\s*\\]\\s*\\(`, 'g'
    ),
    // map[key]?.()
    new RegExp(
      `${m}\\s*\\[\\s*[A-Za-z_$][A-Za-z0-9_$]*\\s*\\]\\s*\\?\\.\\s*\\(`, 'g'
    ),
    // map.get(key)?.() or map.get(key).call(...)
    new RegExp(
      `${m}\\.get\\s*\\([^)]+\\)\\s*(?:\\?\\.)?\\s*(?:call|apply|\\(\\s*\\))`, 'g'
    ),
    // values obtained via Object.values / entries are called
    new RegExp(
      `Object\\.values\\s*\\(\\s*${m}\\s*\\).*\\(\\s*\\)`, 'g'
    ),
    // forEach / map callback body invokes the value
    new RegExp(
      `${m}\\.forEach\\s*\\(\\s*(?:function\\s*)?\\(?\\s*[A-Za-z_$]\\w*\\s*\\)?\\s*(?:=>|\\{[^}]*\\()`, 'g'
    ),
    new RegExp(
      `for\\s*\\(.*\\bof\\s+Object\\.entries\\s*\\(\\s*${m}\\s*\\).*\\(\\s*\\)`, 'g'
    ),
    new RegExp(
      `for\\s*\\(.*\\bof\\s+Object\\.values\\s*\\(\\s*${m}\\s*\\).*\\(\\s*\\)`, 'g'
    ),
    // Map.get(key).call(...)  /  Map.get(key)?.()
    new RegExp(`${m}\\.get\\s*\\([^)]+\\)\\.call\\s*\\(`, 'g'),
    new RegExp(`${m}\\.get\\s*\\([^)]+\\)\\?\\.\\s*\\(`, 'g'),
    // .set(key, fn) — registering a function into the map (indirect callability)
    new RegExp(`${m}\\.set\\s*\\(\\s*['"\`][^'"\`]*['"\`]\\s*,\\s*[A-Za-z_$]`, 'g'),
  ];

  const allContent = [fileContent, ...allFiles.values()];
  let isIterated = false;
  let isCalled = false;

  for (const c of allContent) {
    if (!isIterated) {
      for (const p of iterationPatterns) {
        p.lastIndex = 0;
        if (p.test(c)) { isIterated = true; break; }
      }
    }
    if (!isCalled) {
      for (const p of callPatterns) {
        p.lastIndex = 0;
        if (p.test(c)) { isCalled = true; break; }
      }
    }
    if (isIterated && isCalled) break;
  }

  return { isIterated, isCalled };
}

// ---------------------------------------------------------------------------
// 9.3  Callback registration tracing — track if events are triggered
// ---------------------------------------------------------------------------

/**
 * Search the entire project for evidence that `eventName` is ever triggered /
 * emitted / dispatched.
 *
 * @returns An object with `isTriggered` flag and, when true, the matching
 *          `triggerPattern` description.
 */
export function traceEventTrigger(
  eventName: string,
  allFiles: Map<string, string>
): { isTriggered: boolean; triggerPattern?: string } {
  const e = escapeRe(eventName);

  const patterns: { re: RegExp; desc: string }[] = [
    // EventEmitter.emit('event') / emitter.emit(eventName)
    {
      re: new RegExp(`\\.emit\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'),
      desc: 'emitter.emit()',
    },
    {
      re: new RegExp(`\\.emit\\s*\\(\\s*${e}\\b`, 'g'),
      desc: 'emitter.emit(variable)',
    },
    // EventEmitter.prototype.emit.call(emitter, 'event')
    {
      re: new RegExp(
        `\\.emit\\.call\\s*\\([^,]+,\\s*['"\`]${e}['"\`]`, 'g'
      ),
      desc: 'emit.call()',
    },
    // dispatchEvent(new CustomEvent('event'))
    {
      re: new RegExp(
        `dispatchEvent\\s*\\(\\s*new\\s+CustomEvent\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'
      ),
      desc: 'dispatchEvent(CustomEvent)',
    },
    // dispatchEvent(new Event('event'))
    {
      re: new RegExp(
        `dispatchEvent\\s*\\(\\s*new\\s+Event\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'
      ),
      desc: 'dispatchEvent(Event)',
    },
    // window.dispatchEvent(...)
    {
      re: new RegExp(
        `window\\.dispatchEvent\\s*\\(\\s*new\\s+(?:Custom)?Event\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'
      ),
      desc: 'window.dispatchEvent()',
    },
    // document.dispatchEvent(...)
    {
      re: new RegExp(
        `document\\.dispatchEvent\\s*\\(\\s*new\\s+(?:Custom)?Event\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'
      ),
      desc: 'document.dispatchEvent()',
    },
    // postMessage({ type: 'event' })
    {
      re: new RegExp(
        `postMessage\\s*\\(\\s*\\{[^}]*type\\s*:\\s*['"\`]${e}['"\`]`, 'g'
      ),
      desc: 'postMessage()',
    },
    // window.postMessage / parent.postMessage / self.postMessage
    {
      re: new RegExp(
        `(?:window|parent|self|top)\\.postMessage\\s*\\(\\s*\\{[^}]*type\\s*:\\s*['"\`]${e}['"\`]`, 'g'
      ),
      desc: 'window.postMessage()',
    },
    // emit('event')
    {
      re: new RegExp(`\\bemit\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'),
      desc: 'emit()',
    },
    // trigger('event')
    {
      re: new RegExp(`\\btrigger\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'),
      desc: 'trigger()',
    },
    // fire('event')
    {
      re: new RegExp(`\\bfire\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'),
      desc: 'fire()',
    },
    // broadcast('event') / publish('event')
    {
      re: new RegExp(
        `\\b(?:broadcast|publish|dispatch|sendEvent|raiseEvent)\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'
      ),
      desc: 'broadcast/publish/dispatch()',
    },
    // Generic .trigger('event') — jQuery / Backbone style
    {
      re: new RegExp(`\\.trigger\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'),
      desc: '.trigger()',
    },
    // .fire('event')
    {
      re: new RegExp(`\\.fire\\s*\\(\\s*['"\`]${e}['"\`]`, 'g'),
      desc: '.fire()',
    },
  ];

  for (const [, content] of allFiles) {
    for (const { re, desc } of patterns) {
      re.lastIndex = 0;
      if (re.test(content)) {
        return { isTriggered: true, triggerPattern: desc };
      }
    }
  }

  return { isTriggered: false };
}

// ---------------------------------------------------------------------------
// 9.4  Combined data‑flow analysis
// ---------------------------------------------------------------------------

/**
 * Perform data‑flow analysis on a single `DeadCodeItem` and return an extended
 * suspicious reason if the item appears to be dynamically referenced.
 *
 * Checks (in priority order):
 *  1. Dynamic call via variable tracing  ->  dynamic_call_resolved / dynamic_call_unresolved
 *  2. Map / table usage                  ->  callback_registered
 *  3. Event trigger                      ->  event_handler
 *
 * @returns An `ExtendedSuspiciousReason` or null if no dynamic pattern detected.
 */
export function analyzeDataFlow(
  item: DeadCodeItem,
  fileContent: string,
  allFiles: Map<string, string>
): ExtendedSuspiciousReason | null {
  const name = item.name;

  // --- 1. Dynamic call resolution via variable tracing --------------------

  // 1a. Check if name appears in bracket‑notation call patterns
  const hasDynamicCall = checkDynamicCallPatterns(name, fileContent, allFiles);
  if (hasDynamicCall) {
    // Try to resolve the call target through assignment chains
    const resolved = traceVariableValue(name, fileContent, allFiles, 5);
    if (resolved) {
      // Verify the resolved value is actually used in a dynamic call
      if (
        resolved !== name &&
        checkDynamicCallPatterns(resolved, fileContent, allFiles)
      ) {
        return 'dynamic_call_resolved';
      }
      // name itself is the string constant used in calls
      return 'dynamic_call_resolved';
    }
    // Pattern exists but we cannot resolve the target
    return 'dynamic_call_unresolved';
  }

  // 1b. name might be a variable whose *value* is used in a dynamic call
  const traced = traceVariableValue(name, fileContent, allFiles, 5);
  if (traced && traced !== name) {
    if (checkDynamicCallPatterns(traced, fileContent, allFiles)) {
      return 'dynamic_call_resolved';
    }
    // Variable resolves but the resolved string is never called dynamically
    // — fall through to other checks
  }

  // --- 2. Map / table callback registration -------------------------------

  if (isNameInMapCallbacks(name, fileContent, allFiles)) {
    return 'callback_registered';
  }

  // --- 3. Event trigger ---------------------------------------------------

  const ev = traceEventTrigger(name, allFiles);
  if (ev.isTriggered) {
    return 'event_handler';
  }

  return null;
}

// ---------------------------------------------------------------------------
// 9.5  Performance guard
// ---------------------------------------------------------------------------

/**
 * Decide whether full cross‑file data‑flow analysis is affordable.
 *
 * Returns `false` when the project exceeds 100 000 total source lines,
 * signalling that callers should degrade to file‑level analysis only.
 */
export function shouldApplyDataFlow(
  fileCount: number,
  totalLines: number
): boolean {
  return totalLines <= 100_000;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Check whether `name` (a literal string) appears in bracket‑notation dynamic
 * call patterns such as `registry[name]()` or `obj['name']()`.
 */
function checkDynamicCallPatterns(
  name: string,
  fileContent: string,
  allFiles: Map<string, string>
): boolean {
  const patterns: RegExp[] = [
    // obj['name']()  /  obj["name"]()
    new RegExp(`\\w+\\s*\\[\\s*['"\`]${escapeRe(name)}['"\`]\\s*\\]\\s*\\(`, 'g'),
    // obj['name']?.()
    new RegExp(`\\w+\\s*\\[\\s*['"\`]${escapeRe(name)}['"\`]\\s*\\]\\s*\\?\\.\\s*\\(`, 'g'),
  ];

  for (const p of patterns) {
    if (p.test(fileContent)) return true;
    for (const [, c] of allFiles) {
      if (c !== fileContent && p.test(c)) return true;
    }
  }
  return false;
}

/**
 * Check whether `name` is used as a value inside a map / registry whose
 * entries are subsequently called as functions.
 *
 * Detected patterns:
 *   - handlers['x'] = name
 *   - handlers.set('x', name)
 *   - for (.. of Object.entries(handlers)) { .. }  where name is a value
 *   - handlers.forEach(fn => fn())  where name is a value
 */
function isNameInMapCallbacks(
  name: string,
  fileContent: string,
  allFiles: Map<string, string>
): boolean {
  const n = escapeRe(name);

  const valuePatterns: RegExp[] = [
    // Map or object literal containing name as a value
    new RegExp(
      `(?:handlers|callbacks|registry|plugins|middleware|services|controllers|routes|listeners|subscriptions)\\s*(?:\\.|\\[)\\s*(?:set\\s*\\(\\s*['"\`][^'"\`]*['"\`]\\s*,\\s*|['"\`][^'"\`]*['"\`]\\s*\\]\\s*=\\s*)${n}\\b`,
      'g'
    ),
    // Generic bracket assignment:  someMap[key] = name
    new RegExp(
      `\\w+\\s*\\[\\s*['"\`][^'"\`]*['"\`]\\s*\\]\\s*=\\s*${n}\\b`, 'g'
    ),
    // Object literal:  { key: name }
    new RegExp(
      `\\{[^}]*:\\s*${n}\\s*[,}]`, 'g'
    ),
    // Array of functions:  [name, otherFn]
    new RegExp(
      `\\[[^\\]]*\\b${n}\\b[^\\]]*\\]`, 'g'
    ),
  ];

  const allContent = [fileContent, ...allFiles.values()];

  for (const c of allContent) {
    for (const p of valuePatterns) {
      p.lastIndex = 0;
      if (p.test(c)) return true;
    }
  }
  return false;
}

/**
 * Escape a string for safe inclusion inside a `new RegExp(...)`.
 */
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
