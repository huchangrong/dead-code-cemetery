import { createWriteStream, type WriteStream } from 'node:fs';
import type { DeadCodeItem } from '../scanners/js-ts-scanner.js';
import type { GitTraceItem } from '../git/git-archaeology.js';
import type { EpitaphEntry, CemeteryStats, CleanupRecommendations } from './epitaph-generator.js';

// =============================================================================
// 类型定义
// =============================================================================

export type StreamMessageType = 'progress' | 'result' | 'summary' | 'error' | 'meta';

interface StreamProgressMessage {
  type: 'progress';
  phase: number;
  current: number;
  total: number;
  message: string;
}

interface StreamResultMessage {
  type: 'result';
  data: DeadCodeItem | GitTraceItem | EpitaphEntry;
}

interface StreamSummaryMessage {
  type: 'summary';
  data: {
    stats: CemeteryStats;
    cleanup: CleanupRecommendations;
    totalItems: number;
    totalLines: number;
  };
}

interface StreamErrorMessage {
  type: 'error';
  message: string;
  file?: string;
  phase?: number;
}

interface StreamMetaMessage {
  type: 'meta';
  schema: string;
  generatedAt: string;
  totalItems: number;
}

export type StreamMessage =
  | StreamProgressMessage
  | StreamResultMessage
  | StreamSummaryMessage
  | StreamErrorMessage
  | StreamMetaMessage;

// =============================================================================
// 流式输出管理器 (13.1)
// =============================================================================

export class StreamOutput {
  private stream: WriteStream | null = null;
  private filePath: string;
  private isActive = false;

  constructor(outputPath: string) {
    this.filePath = outputPath.endsWith('.jsonl')
      ? outputPath
      : `${outputPath}.jsonl`;
  }

  /**
   * 启动流式输出
   */
  start(): void {
    if (this.isActive) return;

    this.stream = createWriteStream(this.filePath, { encoding: 'utf-8' });
    this.isActive = true;

    // 写入 meta 消息
    this.write({
      type: 'meta',
      schema: 'v1.0',
      generatedAt: new Date().toISOString(),
      totalItems: 0,
    });
  }

  /**
   * 写入一条 JSONL 消息
   */
  write(message: StreamMessage): void {
    if (!this.stream || !this.isActive) return;

    try {
      const line = JSON.stringify(message) + '\n';
      this.stream.write(line);
    } catch (error) {
      // 流式输出错误不应中断扫描 (13.4)
      console.error(`[警告] 流式输出写入失败: ${error}`);
    }
  }

  /**
   * 写入进度消息 (13.2)
   */
  writeProgress(phase: number, current: number, total: number, message: string): void {
    this.write({
      type: 'progress',
      phase,
      current,
      total,
      message,
    });
  }

  /**
   * 写入结果消息 (13.2)
   */
  writeResult(data: DeadCodeItem | GitTraceItem | EpitaphEntry): void {
    this.write({
      type: 'result',
      data,
    });
  }

  /**
   * 写入摘要消息 (13.2)
   */
  writeSummary(stats: CemeteryStats, cleanup: CleanupRecommendations): void {
    this.write({
      type: 'summary',
      data: {
        stats,
        cleanup,
        totalItems: stats.totalItems,
        totalLines: stats.totalLines,
      },
    });
  }

  /**
   * 写入错误消息 (13.2 + 13.4)
   */
  writeError(message: string, file?: string, phase?: number): void {
    this.write({
      type: 'error',
      message,
      file,
      phase,
    });
  }

  /**
   * 更新 meta 消息中的总数
   */
  updateMetaTotal(totalItems: number): void {
    this.write({
      type: 'meta',
      schema: 'v1.0',
      generatedAt: new Date().toISOString(),
      totalItems,
    });
  }

  /**
   * 关闭流式输出
   */
  close(): void {
    if (this.stream) {
      this.stream.end();
      this.stream = null;
      this.isActive = false;
    }
  }

  /**
   * 获取输出文件路径
   */
  getFilePath(): string {
    return this.filePath;
  }

  /**
   * 是否处于活跃状态
   */
  get active(): boolean {
    return this.isActive;
  }
}

// =============================================================================
// 流式输出与标准输出互斥逻辑 (13.3)
// =============================================================================

export function resolveOutputMode(
  streamEnabled: boolean,
  outputPath?: string
): {
  useStream: boolean;
  streamPath: string | null;
  useStdout: boolean;
} {
  if (streamEnabled) {
    // 流式模式：不输出到 stdout
    const streamPath = outputPath
      ? (outputPath.endsWith('.jsonl') ? outputPath : `${outputPath}.jsonl`)
      : 'deadcode-results.jsonl';

    return {
      useStream: true,
      streamPath,
      useStdout: false,
    };
  }

  return {
    useStream: false,
    streamPath: null,
    useStdout: true,
  };
}
