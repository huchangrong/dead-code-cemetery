import { createProgram } from './dist/js-ts-scanner.js';
import { readdirSync, statSync, join } from 'node:fs';

function getSourceFiles(projectPath: string): string[] {
  const files: string[] = [];
  const extensions = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);

  function walk(dir: string) {
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile()) {
        const ext = entry.split('.').pop();
        if (extensions.has(`.${ext}`)) {
          files.push(fullPath);
        }
      }
    }
  }

  walk(projectPath);
  return files;
}

async function test() {
  const projectPath = './test-project';
  console.log('项目路径:', projectPath);
  
  const files = getSourceFiles(projectPath);
  console.log('找到的文件:', files);
  
  try {
    const program = createProgram(projectPath, files);
    console.log('Program 创建成功');
    
    const sourceFiles = program.getSourceFiles();
    console.log('源文件数量:', sourceFiles.length);
    
    for (const sf of sourceFiles) {
      console.log('文件:', sf.fileName);
      console.log('Is declaration file:', sf.isDeclarationFile);
      console.log('Text length:', sf.text?.length || 'undefined');
    }
  } catch (error) {
    console.error('错误:', error);
  }
}

test().catch(console.error);
