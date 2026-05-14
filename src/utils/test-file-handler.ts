import { DeadCodeItem } from '../types.js';
import { isTestFile } from '../analyzers/language-detector.js';

// =============================================================================
// Types
// =============================================================================

export interface TestFileConfig {
  includeTests: boolean;
  excludePaths: string[];
}

export type TestDeadCodeType =
  | 'unused_mock'
  | 'unused_fixture'
  | 'unused_test_helper'
  | 'skipped_test';

export interface TestDeadCodeItem extends DeadCodeItem {
  testType?: TestDeadCodeType;
}

export interface TestFileStats {
  totalTestItems: number;
  byType: Record<TestDeadCodeType, number>;
  skippedTests: number;
  filesWithDeadCode: string[];
}

// =============================================================================
// 10.1 --include-tests parameter parsing
// =============================================================================

export function parseTestFileArgs(args: string[]): TestFileConfig {
  let includeTests = false;
  const excludePaths: string[] = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--include-tests') {
      includeTests = true;
    }
    if (args[i] === '--exclude-paths' && args[i + 1]) {
      const paths = args[i + 1].split(',').map((p) => p.trim()).filter(Boolean);
      excludePaths.push(...paths);
    }
  }

  return { includeTests, excludePaths };
}

// =============================================================================
// 10.2 Test-specific dead code type identification
// =============================================================================

/**
 * Identify the specific test dead code type for a DeadCodeItem found in a test file.
 * Returns null if the item does not match any test-specific pattern.
 */
export function identifyTestDeadCode(
  item: DeadCodeItem,
  fileContent: string
): TestDeadCodeType | null {
  const lines = fileContent.split('\n');

  // 1. Detect skipped tests
  if (isSkippedTest(item, lines)) {
    return 'skipped_test';
  }

  // 2. Detect unused mocks
  if (isUnusedMock(item, fileContent, lines)) {
    return 'unused_mock';
  }

  // 3. Detect unused fixtures
  if (isUnusedFixture(item, fileContent)) {
    return 'unused_fixture';
  }

  // 4. Detect unused test helpers
  if (isUnusedTestHelper(item, fileContent, lines)) {
    return 'unused_test_helper';
  }

  return null;
}

// -- Skipped test detection --

const SKIPPED_TEST_PATTERNS: RegExp[] = [
  /\bit\.skip\s*\(/,
  /\btest\.skip\s*\(/,
  /\bdescribe\.skip\s*\(/,
  /\bxit\s*\(/,
  /\bxdescribe\s*\(/,
  /\b@pytest\.mark\.skip/,
  /\b@unittest\.skip/,
];

function isSkippedTest(item: DeadCodeItem, lines: string[]): boolean {
  // Only check dead_branch items (if false/never-run) or items whose snippet
  // contains a skip pattern
  const snippet = item.codeSnippet || '';
  const relevantLine = lines[item.startLine - 1] || snippet;

  for (const pattern of SKIPPED_TEST_PATTERNS) {
    if (pattern.test(relevantLine)) {
      return true;
    }
  }

  // Also check if the item name itself looks like a skipped test invocation
  if (SKIPPED_TEST_PATTERNS.some((p) => p.test(item.name))) {
    return true;
  }

  return false;
}

// -- Unused mock detection --

const MOCK_CALL_PATTERNS: RegExp[] = [
  /jest\.mock\s*\(\s*['"`]([^'"`]+)['"`]/,
  /vi\.mock\s*\(\s*['"`]([^'"`]+)['"`]/,
  /jest\.mock\s*\(\s*([a-zA-Z_$][\w$]*)/,
  /vi\.mock\s*\(\s*([a-zA-Z_$][\w$]*)/,
];

function isUnusedMock(
  item: DeadCodeItem,
  fileContent: string,
  lines: string[]
): boolean {
  // Check if the item name or snippet contains a mock call
  const snippet = item.codeSnippet || '';
  const line = lines[item.startLine - 1] || '';

  for (const pattern of MOCK_CALL_PATTERNS) {
    const match = pattern.exec(line) || pattern.exec(snippet);
    if (match) {
      // The mock module path is referenced; check if the mock is
      // actually used elsewhere in the file (e.g., mockedFn is called)
      const mockTarget = match[1];
      // Count occurrences of the mock target; if it only appears in
      // the mock call itself, it is unused
      const occurrences = countOccurrences(fileContent, mockTarget);
      if (occurrences <= 1) {
        return true;
      }
    }
  }

  // Check if item type is unused_function and name suggests a mock helper
  if (
    item.type === 'unused_function' &&
    (/^mock/i.test(item.name) || /^createMock/i.test(item.name))
  ) {
    // Verify there are no calls to this function outside its declaration
    const callPattern = new RegExp(
      `\\b${escapeRegex(item.name)}\\s*\\(`,
      'g'
    );
    const callMatches = fileContent.match(callPattern);
    if (!callMatches || callMatches.length <= 1) {
      return true;
    }
  }

  return false;
}

// -- Unused fixture detection --

const FIXTURE_NAME_PATTERNS: RegExp[] = [
  /^(?:const|let|var)\s+(fixture|fixtures|mockData|testData|sampleData|testFixture)\b/,
];

function isUnusedFixture(item: DeadCodeItem, fileContent: string): boolean {
  // Only applies to unused variables
  if (item.type !== 'unused_variable') return false;

  const name = item.name;

  // Direct name match for common fixture variable names
  const fixtureNames = [
    'fixture',
    'fixtures',
    'mockData',
    'testData',
    'sampleData',
    'testFixture',
  ];
  if (fixtureNames.includes(name)) {
    return true;
  }

  // Check if the snippet declares a fixture-like variable
  const snippet = item.codeSnippet || '';
  for (const pattern of FIXTURE_NAME_PATTERNS) {
    if (pattern.test(snippet)) {
      return true;
    }
  }

  // Check naming convention: variables starting with fixture/mock/test
  // that are in a test file and unused
  if (
    item.type === 'unused_variable' &&
    /^(fixture|mock|test|sample)[A-Z_]/.test(name)
  ) {
    return true;
  }

  return false;
}

// -- Unused test helper detection --

const TEST_BLOCK_PATTERNS: RegExp[] = [
  /\bit\s*\(/,
  /\btest\s*\(/,
  /\bdescribe\s*\(/,
  /\bcontext\s*\(/,
  /\bbeforeEach\s*\(/,
  /\bbeforeAll\s*\(/,
  /\bafterEach\s*\(/,
  /\bafterAll\s*\(/,
  /\bsetup\s*\(/,
  /\bteardown\s*\(/,
  /\bdef test_/,
  /\b@pytest/,
];

function isUnusedTestHelper(
  item: DeadCodeItem,
  fileContent: string,
  lines: string[]
): boolean {
  // Only applies to unused functions
  if (item.type !== 'unused_function') return false;

  // Verify the file is actually a test file (by content)
  const hasTestBlocks = TEST_BLOCK_PATTERNS.some((p) => p.test(fileContent));
  if (!hasTestBlocks) return false;

  // Check if the function is called from any test block
  const name = item.name;
  const callPattern = new RegExp(`\\b${escapeRegex(name)}\\s*\\(`, 'g');
  const matches = fileContent.match(callPattern);

  // If the function only appears once (its declaration), it is an unused helper
  if (!matches || matches.length <= 1) {
    return true;
  }

  return false;
}

// =============================================================================
// 10.3 Test file dead code independent statistics and report section
// =============================================================================

export function generateTestFileStats(items: TestDeadCodeItem[]): TestFileStats {
  const byType: Record<TestDeadCodeType, number> = {
    unused_mock: 0,
    unused_fixture: 0,
    unused_test_helper: 0,
    skipped_test: 0,
  };

  const filesSet = new Set<string>();

  for (const item of items) {
    if (item.testType && item.testType in byType) {
      byType[item.testType]++;
    }
    filesSet.add(item.file);
  }

  return {
    totalTestItems: items.length,
    byType,
    skippedTests: byType.skipped_test,
    filesWithDeadCode: Array.from(filesSet).sort(),
  };
}

const TEST_TYPE_DISPLAY_NAMES: Record<TestDeadCodeType, string> = {
  unused_mock: 'Unused Mock',
  unused_fixture: 'Unused Fixture',
  unused_test_helper: 'Unused Test Helper',
  skipped_test: 'Skipped Test',
};

export function generateTestReportSection(stats: TestFileStats): string {
  const lines: string[] = [];

  lines.push('## Test File Dead Code');
  lines.push('');
  lines.push(`- **Total test dead code items**: ${stats.totalTestItems}`);
  lines.push(`- **Skipped tests**: ${stats.skippedTests}`);
  lines.push(`- **Files with dead code**: ${stats.filesWithDeadCode.length}`);
  lines.push('');

  // By-type breakdown
  lines.push('### Test Dead Code Breakdown');
  lines.push('');
  for (const [type, count] of Object.entries(stats.byType)) {
    const displayName = TEST_TYPE_DISPLAY_NAMES[type as TestDeadCodeType] || type;
    const pct =
      stats.totalTestItems > 0
        ? Math.round((count / stats.totalTestItems) * 100)
        : 0;
    const bar = '█'.repeat(
      Math.ceil((count / Math.max(stats.totalTestItems, 1)) * 20)
    );
    lines.push(`- ${displayName}: ${bar} ${count} (${pct}%)`);
  }

  // Files listing
  if (stats.filesWithDeadCode.length > 0) {
    lines.push('');
    lines.push('### Files With Test Dead Code');
    lines.push('');
    for (const file of stats.filesWithDeadCode) {
      lines.push(`- \`${file}\``);
    }
  }

  lines.push('');
  return lines.join('\n');
}

// =============================================================================
// 10.4 Test file exclusion rules
// =============================================================================

/**
 * Filter dead code items based on test file configuration.
 * - If includeTests is false, all items from test files are removed.
 * - If includeTests is true, test file items are kept and annotated with testType.
 * - excludePaths takes priority: matching files are always excluded even with includeTests=true.
 */
export function filterTestDeadCode(
  items: DeadCodeItem[],
  config: TestFileConfig
): TestDeadCodeItem[] {
  const { includeTests, excludePaths } = config;
  const result: TestDeadCodeItem[] = [];

  for (const item of items) {
    const isTest = isTestFile(item.file);

    if (!isTest) {
      // Non-test files always pass through
      result.push(item);
      continue;
    }

    // Test file: check excludePaths priority first
    if (isPathExcluded(item.file, excludePaths)) {
      // excludePaths takes priority -- skip this item
      continue;
    }

    if (!includeTests) {
      // Not including tests -- skip test file items
      continue;
    }

    // includeTests=true and not excluded: keep and annotate
    const annotated: TestDeadCodeItem = { ...item };
    annotated.testType = detectTestTypeFromItem(item);
    result.push(annotated);
  }

  return result;
}

/**
 * Determine whether a file should be scanned based on test file config.
 * Returns true only if includeTests=true AND the file does not match excludePaths.
 */
export function shouldScanTestFiles(
  config: TestFileConfig,
  filePath: string
): boolean {
  if (!isTestFile(filePath)) {
    // Non-test files are always scanned (this function only gates test files)
    return true;
  }

  if (!config.includeTests) {
    return false;
  }

  if (isPathExcluded(filePath, config.excludePaths)) {
    return false;
  }

  return true;
}

// =============================================================================
// Internal helpers
// =============================================================================

function isPathExcluded(filePath: string, excludePaths: string[]): boolean {
  const normalizedPath = filePath.replace(/\\/g, '/');
  for (const excludePath of excludePaths) {
    const normalizedExclude = excludePath.replace(/\\/g, '/');
    if (
      normalizedPath.startsWith(normalizedExclude) ||
      normalizedPath.includes(normalizedExclude)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Best-effort detection of test dead code type from item metadata alone
 * (without full file content). Used during the filter pass when we
 * may not have already run the full identifyTestDeadCode analysis.
 */
function detectTestTypeFromItem(item: DeadCodeItem): TestDeadCodeType | undefined {
  const name = item.name;
  const snippet = item.codeSnippet || '';

  // Skipped test patterns
  if (
    SKIPPED_TEST_PATTERNS.some((p) => p.test(snippet) || p.test(name))
  ) {
    return 'skipped_test';
  }

  // Unused mock patterns
  if (
    MOCK_CALL_PATTERNS.some((p) => p.test(snippet)) ||
    /^mock/i.test(name) ||
    /^createMock/i.test(name)
  ) {
    return 'unused_mock';
  }

  // Unused fixture patterns
  const fixtureNames = [
    'fixture',
    'fixtures',
    'mockData',
    'testData',
    'sampleData',
    'testFixture',
  ];
  if (
    item.type === 'unused_variable' &&
    (fixtureNames.includes(name) ||
      /^(fixture|mock|test|sample)[A-Z_]/.test(name))
  ) {
    return 'unused_fixture';
  }

  // Unused test helper (unused functions in test files)
  if (item.type === 'unused_function') {
    return 'unused_test_helper';
  }

  return undefined;
}

function countOccurrences(text: string, search: string): number {
  let count = 0;
  let pos = text.indexOf(search);
  while (pos !== -1) {
    count++;
    pos = text.indexOf(search, pos + search.length);
  }
  return count;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
