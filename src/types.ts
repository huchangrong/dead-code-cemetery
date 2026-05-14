export interface DeadCodeItem {
  id: string;
  type: 'unused_function' | 'unused_variable' | 'unused_file' | 'deprecated_config' | 'dead_branch';
  name: string;
  file: string;
  startLine: number;
  endLine: number;
  lineCount: number;
  confidence: 'high' | 'medium';
  confidenceReason?: string;
  codeSnippet: string;
  referencedBy: string[];
  references: string[];
}

export interface ScannerConfig {
  projectPath: string;
  excludePaths: string[];
  excludeExports: boolean;
  excludeTypes: boolean;
  entryFiles?: string[];
}

export interface ScanResult {
  items: DeadCodeItem[];
  summary: {
    totalItems: number;
    byType: Record<string, number>;
    byConfidence: Record<string, number>;
  };
  errors: string[];
  warnings?: string[];
  skippedFiles?: SkippedFile[];
}

export interface SkippedFile {
  file: string;
  reason: string;
}

export type SupportedLanguage =
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'go'
  | 'rust'
  | 'java'
  | 'csharp'
  | 'kotlin'
  | 'swift';

export interface GitTraceItem {
  lastModified: string;
  lastAuthor: string;
  lastCommitMessage: string;
  lastCommitHash: string;
  createdDate: string;
  createdAuthor: string;
  createdCommitHash: string;
  commitCount: number;
  authors: string[];
}

export interface Phase2Result {
  traces: Map<string, GitTraceItem>;
  warnings: string[];
  errors: string[];
  isGitRepo: boolean;
}

export interface EpitaphEntry {
  id: string;
  name: string;
  type: DeadCodeItem['type'];
  file: string;
  startLine: number;
  endLine: number;
  lineCount: number;
  confidence: 'high' | 'medium';
  confidenceReason?: string;
  lastModified: string;
  lastAuthor: string;
  lastCommitMessage: string;
  commitCount: number;
  authors: string[];
  epitaph: string;
}

export interface Phase3Result {
  entries: EpitaphEntry[];
  warnings: string[];
}

export type OutputFormat = 'markdown' | 'html';

export interface ToolchainStatus {
  name: string;
  available: boolean;
  version?: string;
  degraded: boolean;
}

export interface IncrementalConfig {
  since: string;
  sinceType: 'commit_hash' | 'date' | 'invalid';
  isGitRepo: boolean;
  changedFiles: string[];
}

export interface AgentReport {
  skill: string;
  version: string;
  status: 'success' | 'partial' | 'failed';
  params: Record<string, unknown>;
  phases: ScanPhaseResult[];
  output: string;
  warnings: string[];
  errors: string[];
}

export interface ScanPhaseResult {
  phase: number;
  status: 'success' | 'skipped' | 'failed';
  message: string;
  data?: unknown;
}

export interface DebugConfig {
  verbose: boolean;
  debugLogPath?: string;
  verboseTimestamps: boolean;
}

export interface ResolvedFrameworkRules {
  entryFiles: string[];
  excludePatterns: string[];
  suspiciousPatterns: Array<{ regex: RegExp; reason: string }>;
  decoratorWhitelist: string[];
}

export interface SchemaVersion {
  major: number;
  minor: number;
}
