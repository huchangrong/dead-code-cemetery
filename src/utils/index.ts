export { initDebugMode, debugPhase1, debugPhase2, debugPerformance, startTimer, endTimer } from './debug-mode.js';
export type { DebugConfig } from './debug-mode.js';
export { generateVersionHeader, selectVersion, generateSchemaDoc, CURRENT_VERSION } from './schema-version.js';
export type { SchemaVersion } from './schema-version.js';
export { detectRevivals, parseRevivalPeriod } from './revival-warning.js';
export { filterTestDeadCode, generateTestFileStats } from './test-file-handler.js';
export type { TestDeadCodeItem, TestFileStats } from './test-file-handler.js';
export { generateDeleteSuggestions, generateCleanupScript, generateIdeConfig, writeIdeConfig } from './ide-integration.js';
