import { workerData, parentPort } from 'node:worker_threads';
import type { DeadCodeItem } from '../scanners/js-ts-scanner.js';
import type { SupportedLanguage } from '../analyzers/language-detector.js';

// =============================================================================
// Worker 入口
// =============================================================================

interface WorkerInput {
  language: SupportedLanguage;
  files: string[];
  config: {
    projectPath: string;
    excludePaths: string[];
    excludeExports: boolean;
    excludeTypes: boolean;
  };
}

async function executeScan(): Promise<void> {
  const { language, files, config } = workerData as WorkerInput;

  try {
    let items: DeadCodeItem[] = [];

    // 根据语言动态导入对应的扫描器
    switch (language) {
      case 'javascript':
      case 'typescript': {
        const { scanJavaScriptTypeScript } = await import('../scanners/js-ts-scanner.js');
        items = scanJavaScriptTypeScript({
          projectPath: config.projectPath,
          excludePaths: config.excludePaths,
          excludeExports: config.excludeExports,
          excludeTypes: config.excludeTypes,
        });
        break;
      }
      case 'python': {
        const { scanPython } = await import('./python-scanner.js');
        items = scanPython({
          projectPath: config.projectPath,
          excludePaths: config.excludePaths,
          excludeExports: config.excludeExports,
          excludeTypes: config.excludeTypes,
        });
        break;
      }
      case 'go': {
        const { scanGo } = await import('../scanners/go-scanner.js');
        items = scanGo({
          projectPath: config.projectPath,
          excludePaths: config.excludePaths,
          excludeExports: config.excludeExports,
          excludeTypes: config.excludeTypes,
        });
        break;
      }
      case 'rust': {
        const { scanRust } = await import('./rust-scanner.js');
        items = scanRust({
          projectPath: config.projectPath,
          excludePaths: config.excludePaths,
          excludeExports: config.excludeExports,
          excludeTypes: config.excludeTypes,
        });
        break;
      }
      default: {
        // 未知语言，使用正则扫描器
        const { scanWithRegex } = await import('../scanners/regex-scanner.js');
        items = scanWithRegex({
          projectPath: config.projectPath,
          excludePaths: config.excludePaths,
          excludeExports: config.excludeExports,
          excludeTypes: config.excludeTypes,
          languages: [language],
        });
        break;
      }
    }

    // 过滤只属于指定文件的结果
    const fileSet = new Set(files);
    const filteredItems = items.filter((item) => fileSet.has(item.file));

    parentPort?.postMessage({
      type: 'result',
      data: filteredItems,
    });
  } catch (error) {
    parentPort?.postMessage({
      type: 'error',
      error: String(error),
    });
  }
}

executeScan();
