import type { ScanResult } from '../main-scanner.js';
import type { Phase2Result } from '../git/git-archaeology.js';
import type { Phase3Result, EpitaphEntry } from './epitaph-generator.js';

// =============================================================================
// 类型定义
// =============================================================================

interface InteractiveConfig {
  enableFilter: boolean;
  enableSort: boolean;
  enableSearch: boolean;
  enableVirtualScroll: boolean;
  virtualScrollThreshold: number;
  enableExport: boolean;
  enableIdeLinks: boolean;
}

// =============================================================================
// 常量
// =============================================================================

const DEFAULT_CONFIG: InteractiveConfig = {
  enableFilter: true,
  enableSort: true,
  enableSearch: true,
  enableVirtualScroll: true,
  virtualScrollThreshold: 1000,
  enableExport: true,
  enableIdeLinks: true,
};

// =============================================================================
// 交互式 HTML 报告生成 (14.1-14.8)
// =============================================================================

export function generateInteractiveHtmlReport(
  result: ScanResult,
  phase2: Phase2Result,
  phase3: Phase3Result,
  config: Partial<InteractiveConfig> = {}
): string {
  const fullConfig = { ...DEFAULT_CONFIG, ...config };
  const { entries, cleanup, stats, isSimplified } = phase3;

  // 构建 JSON 数据嵌入到 HTML 中
  const jsonData = JSON.stringify({
    entries,
    cleanup,
    stats,
    isSimplified,
    traces: Object.fromEntries(phase2.traces),
  });

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>⚰️ 死代码墓地报告（交互式）</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #1a1a2e; color: #e0e0e0; line-height: 1.6; padding: 20px;
      max-width: 1400px; margin: 0 auto;
    }
    h1 { color: #c0c0c0; border-bottom: 2px solid #333; padding-bottom: 10px; margin-bottom: 20px; }
    h2 { color: #a0a0a0; margin-top: 24px; margin-bottom: 12px; font-size: 1.3em; }

    /* 过滤控件 (14.2) */
    .controls {
      background: #16213e; padding: 16px; border-radius: 8px; margin: 16px 0;
      display: flex; flex-wrap: wrap; gap: 12px; align-items: center;
      border: 1px solid #333;
    }
    .control-group { display: flex; align-items: center; gap: 6px; }
    .control-group label { color: #888; font-size: 0.9em; white-space: nowrap; }
    select, input[type="text"], input[type="number"] {
      background: #0d1117; color: #e0e0e0; border: 1px solid #444;
      padding: 6px 10px; border-radius: 4px; font-size: 0.9em;
    }
    select:focus, input:focus { border-color: #533483; outline: none; }
    button {
      background: #533483; color: white; border: none; padding: 6px 14px;
      border-radius: 4px; cursor: pointer; font-size: 0.9em; transition: background 0.2s;
    }
    button:hover { background: #7b52a0; }
    button.secondary { background: #333; }
    button.secondary:hover { background: #555; }

    /* 统计卡片 */
    .stats-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 12px; margin: 16px 0;
    }
    .stat-card {
      background: #16213e; padding: 14px; border-radius: 8px; text-align: center;
      border: 1px solid #333;
    }
    .stat-card .value { font-size: 1.8em; font-weight: bold; color: #e94560; }
    .stat-card .label { color: #888; font-size: 0.85em; }

    /* 虚拟滚动容器 (14.6) */
    .scroll-container {
      max-height: 600px; overflow-y: auto; position: relative;
      border: 1px solid #333; border-radius: 8px;
    }
    .scroll-container::-webkit-scrollbar { width: 8px; }
    .scroll-container::-webkit-scrollbar-track { background: #1a1a2e; }
    .scroll-container::-webkit-scrollbar-thumb { background: #533483; border-radius: 4px; }

    .virtual-spacer { width: 100%; }
    .visible-area { position: absolute; left: 0; right: 0; }

    /* 墓碑卡片 */
    .tombstone {
      background: #0f3460; padding: 14px; margin: 8px 12px; border-radius: 8px;
      border-left: 4px solid #533483; transition: transform 0.2s; cursor: pointer;
    }
    .tombstone:hover { transform: translateX(4px); background: #133b6b; }
    .tombstone .name { font-size: 1.05em; font-weight: bold; color: #e94560; }
    .tombstone .meta { color: #888; font-size: 0.85em; margin-top: 4px; }
    .tombstone .epitaph {
      font-style: italic; color: #c0c0c0; margin-top: 6px; padding: 8px;
      background: #1a1a2e; border-radius: 4px; font-size: 0.9em;
    }
    .tombstone .warning-text { color: #ff9800; }
    .confidence-high { color: #e94560; font-weight: bold; }
    .confidence-medium { color: #f57c00; font-weight: bold; }
    .code-snippet {
      background: #0d1117; padding: 10px; border-radius: 4px;
      font-family: 'Cascadia Code', 'Fira Code', monospace;
      white-space: pre-wrap; color: #8b949e; margin-top: 8px;
      overflow-x: auto; font-size: 0.85em;
    }

    /* 清理建议 */
    .cleanup-section { margin-top: 16px; }
    .cleanup-section ul { list-style: none; padding: 0; }
    .cleanup-section li {
      margin: 4px 0; padding: 8px 12px; background: #16213e;
      border-radius: 4px; border-left: 3px solid #333; font-size: 0.9em;
    }

    /* 结果计数 */
    .result-count {
      color: #888; font-size: 0.9em; margin: 8px 12px; padding: 4px 0;
      border-bottom: 1px solid #333;
    }

    /* IDE 链接样式 (14.5) */
    .ide-link { color: #4fc3f7; text-decoration: none; font-size: 0.8em; margin-left: 8px; }
    .ide-link:hover { text-decoration: underline; }

    @media (max-width: 768px) {
      .controls { flex-direction: column; align-items: stretch; }
      body { padding: 12px; }
    }
  </style>
</head>
<body>
  <h1>⚰️ 死代码墓地报告（交互式）</h1>

  <div class="stats-grid" id="statsGrid"></div>

  ${fullConfig.enableFilter || fullConfig.enableSort || fullConfig.enableSearch ? `
  <div class="controls" id="controls">
    ${fullConfig.enableFilter ? `
    <div class="control-group">
      <label>置信度:</label>
      <select id="filterConfidence">
        <option value="">全部</option>
        <option value="high">高</option>
        <option value="medium">中</option>
      </select>
    </div>
    <div class="control-group">
      <label>类型:</label>
      <select id="filterType">
        <option value="">全部</option>
        <option value="unused_function">未使用函数</option>
        <option value="unused_variable">未使用变量</option>
        <option value="unused_file">未使用文件</option>
        <option value="dead_branch">死分支</option>
        <option value="deprecated_config">废弃配置</option>
      </select>
    </div>
    <div class="control-group">
      <label>作者:</label>
      <select id="filterAuthor">
        <option value="">全部</option>
      </select>
    </div>
    <div class="control-group">
      <label>存活天数:</label>
      <input type="number" id="filterMinDays" placeholder="最小" style="width:70px">
      <span style="color:#888">-</span>
      <input type="number" id="filterMaxDays" placeholder="最大" style="width:70px">
    </div>
    ` : ''}

    ${fullConfig.enableSort ? `
    <div class="control-group">
      <label>排序:</label>
      <select id="sortBy">
        <option value="lineCount">行数</option>
        <option value="lifespanDays">存活天数</option>
        <option value="createdAt">创建时间</option>
        <option value="diedAt">死亡时间</option>
      </select>
      <button id="sortDirBtn" class="secondary" title="切换排序方向">↓</button>
    </div>
    ` : ''}

    ${fullConfig.enableSearch ? `
    <div class="control-group" style="flex:1">
      <label>搜索:</label>
      <input type="text" id="searchInput" placeholder="名称/文件/commit message" style="flex:1;min-width:150px">
    </div>
    ` : ''}

    ${fullConfig.enableExport ? `
    <div class="control-group">
      <button id="exportCsvBtn" class="secondary">导出 CSV</button>
      <button id="exportJsonBtn" class="secondary">导出 JSON</button>
    </div>
    ` : ''}
  </div>
  ` : ''}

  <div class="result-count" id="resultCount"></div>

  <div id="entryList" class="scroll-container"></div>

  <h2>清理建议</h2>
  <div id="cleanupSection"></div>

  <script>
    // 嵌入的数据
    const DATA = ${jsonData};

    // 状态管理
    let filteredEntries = [...DATA.entries];
    let sortField = 'lineCount';
    let sortDir = -1; // -1 = 降序
    const ITEM_HEIGHT = 160; // 估计每个卡片高度
    const OVERSCAN = 5;

    // 类型显示名映射
    const TYPE_NAMES = {
      unused_function: '未使用函数',
      unused_variable: '未使用变量',
      unused_file: '未使用文件',
      dead_branch: '死分支',
      deprecated_config: '废弃配置',
    };

    const CONFIDENCE_REASON_NAMES = {
      exported_unused: '导出但未使用',
      decorator_registration: '装饰器注册',
      dynamic_call: '动态调用',
      dynamic_import: '动态导入',
      global_registration: '全局注册',
    };

    // 初始化统计卡片
    function renderStats() {
      const grid = document.getElementById('statsGrid');
      const s = DATA.stats;
      grid.innerHTML = [
        { value: s.totalItems, label: '死代码项' },
        { value: s.totalLines, label: '总行数' },
        { value: s.byConfidence.high, label: '高置信度' },
        { value: s.byConfidence.medium, label: '中置信度' },
        s.longestLived ? { value: s.longestLived.days + '天', label: '最长寿' } : null,
        s.shortestLived ? { value: s.shortestLived.days + '天', label: '最短命' } : null,
      ].filter(Boolean).map(item =>
        '<div class="stat-card"><div class="value">' + item.value + '</div><div class="label">' + item.label + '</div></div>'
      ).join('');
    }

    // 初始化作者过滤器
    function initAuthorFilter() {
      const authors = new Set();
      DATA.entries.forEach(e => {
        if (e.trace && e.trace.author && e.trace.author !== '未知') {
          authors.add(e.trace.author);
        }
      });
      const select = document.getElementById('filterAuthor');
      if (select) {
        [...authors].sort().forEach(a => {
          const opt = document.createElement('option');
          opt.value = a;
          opt.textContent = a;
          select.appendChild(opt);
        });
      }
    }

    // 应用过滤和排序 (14.2 + 14.3)
    function applyFilters() {
      const confFilter = document.getElementById('filterConfidence')?.value || '';
      const typeFilter = document.getElementById('filterType')?.value || '';
      const authorFilter = document.getElementById('filterAuthor')?.value || '';
      const minDays = parseInt(document.getElementById('filterMinDays')?.value) || 0;
      const maxDays = parseInt(document.getElementById('filterMaxDays')?.value) || Infinity;
      const search = (document.getElementById('searchInput')?.value || '').toLowerCase();

      filteredEntries = DATA.entries.filter(entry => {
        if (confFilter && entry.confidence !== confFilter) return false;
        if (typeFilter && entry.type !== typeFilter) return false;
        if (authorFilter && (!entry.trace || entry.trace.author !== authorFilter)) return false;
        if (entry.trace) {
          const days = entry.trace.lifespanDays || 0;
          if (days < minDays || days > maxDays) return false;
        }
        if (search) {
          const searchTarget = [
            entry.name,
            entry.file,
            entry.trace?.creationMessage || '',
            entry.trace?.deathMessage || '',
          ].join(' ').toLowerCase();
          if (!searchTarget.includes(search)) return false;
        }
        return true;
      });

      // 排序 (14.3)
      filteredEntries.sort((a, b) => {
        let valA, valB;
        if (sortField === 'lifespanDays') {
          valA = a.trace?.lifespanDays || 0;
          valB = b.trace?.lifespanDays || 0;
        } else if (sortField === 'createdAt' || sortField === 'diedAt') {
          valA = a.trace?.[sortField] || '';
          valB = b.trace?.[sortField] || '';
          return sortDir * valA.localeCompare(valB);
        } else {
          valA = a[sortField] || 0;
          valB = b[sortField] || 0;
        }
        return sortDir * (valA - valB);
      });

      // 更新 URL 参数 (14.7)
      updateUrlParams();

      renderEntries();
    }

    // URL 参数持久化 (14.7)
    function updateUrlParams() {
      const params = new URLSearchParams();
      const conf = document.getElementById('filterConfidence')?.value;
      const type = document.getElementById('filterType')?.value;
      const author = document.getElementById('filterAuthor')?.value;
      const minDays = document.getElementById('filterMinDays')?.value;
      const maxDays = document.getElementById('filterMaxDays')?.value;
      const search = document.getElementById('searchInput')?.value;
      if (conf) params.set('confidence', conf);
      if (type) params.set('type', type);
      if (author) params.set('author', author);
      if (minDays) params.set('minDays', minDays);
      if (maxDays) params.set('maxDays', maxDays);
      if (search) params.set('q', search);
      params.set('sort', sortField);
      params.set('dir', sortDir > 0 ? 'asc' : 'desc');
      history.replaceState(null, '', '?' + params.toString());
    }

    function loadUrlParams() {
      const params = new URLSearchParams(window.location.search);
      const conf = params.get('confidence');
      const type = params.get('type');
      const author = params.get('author');
      const minDays = params.get('minDays');
      const maxDays = params.get('maxDays');
      const search = params.get('q');
      const sort = params.get('sort');
      const dir = params.get('dir');
      if (conf) document.getElementById('filterConfidence').value = conf;
      if (type) document.getElementById('filterType').value = type;
      if (author) document.getElementById('filterAuthor').value = author;
      if (minDays) document.getElementById('filterMinDays').value = minDays;
      if (maxDays) document.getElementById('filterMaxDays').value = maxDays;
      if (search) document.getElementById('searchInput').value = search;
      if (sort) sortField = sort;
      if (dir === 'asc') sortDir = 1;
    }

    // IDE 链接生成 (14.5)
    function generateIdeLink(file, line) {
      const encodedPath = encodeURIComponent(file);
      return {
        vscode: 'vscode://file/' + file + ':' + line,
        webstorm: 'webstorm://open?file=' + file + '&line=' + line,
      };
    }

    // 渲染单条墓碑
    function renderTombstone(entry) {
      const trace = entry.trace;
      const ideLinks = generateIdeLink(entry.file, entry.startLine);
      return '<div class="tombstone" data-id="' + entry.id + '">' +
        '<div class="name">' + escHtml(entry.name) +
          ' <a class="ide-link" href="' + ideLinks.vscode + '" title="在 VS Code 中打开">VS Code</a>' +
          ' <a class="ide-link" href="' + ideLinks.webstorm + '" title="在 WebStorm 中打开">WebStorm</a>' +
        '</div>' +
        '<div class="meta">' +
          escHtml(entry.file) + ':' + entry.startLine + '-' + entry.endLine +
          ' | ' + (TYPE_NAMES[entry.type] || entry.type) +
          ' | ' + entry.lineCount + ' 行' +
          ' | <span class="confidence-' + entry.confidence + '">' + (entry.confidence === 'high' ? '高' : '中') + '</span>' +
          (entry.confidenceReason ? ' | ' + (CONFIDENCE_REASON_NAMES[entry.confidenceReason] || entry.confidenceReason) : '') +
        '</div>' +
        '<div class="meta">职责: ' + escHtml(entry.purpose) + ' | 死因: ' + entry.deathCause + '</div>' +
        (trace ? '<div class="meta">' +
          (trace.author !== '未知' ? '墓碑匠: ' + escHtml(trace.author) : '') +
          (trace.createdAt !== '未知' ? ' | 出生: ' + formatDate(trace.createdAt) : '') +
          (trace.diedAt ? ' | 死亡: ' + formatDate(trace.diedAt) : '') +
          (trace.lifespanDays > 0 ? ' | 存活: ' + trace.lifespanDays + ' 天' : trace.diedAt ? ' | 出生即死亡' : '') +
        '</div>' : '') +
        '<div class="epitaph">🪦 ' + escHtml(entry.epitaph) + '</div>' +
        (entry.isSuspicious ? '<div class="epitaph warning-text">⚠️ ' + escHtml(entry.suspiciousWarning || '') + '</div>' : '') +
        (entry.codeSnippet ? '<div class="code-snippet">' + escHtml(entry.codeSnippet) + '</div>' : '') +
      '</div>';
    }

    // 虚拟滚动渲染 (14.6)
    function renderEntries() {
      const container = document.getElementById('entryList');
      const countEl = document.getElementById('resultCount');
      countEl.textContent = '显示 ' + filteredEntries.length + ' / ' + DATA.entries.length + ' 条';

      if (!${fullConfig.enableVirtualScroll} || filteredEntries.length <= ${fullConfig.virtualScrollThreshold}) {
        // 非虚拟滚动模式
        container.innerHTML = filteredEntries.map(renderTombstone).join('');
        container.style.position = 'relative';
        return;
      }

      // 虚拟滚动模式
      const totalHeight = filteredEntries.length * ITEM_HEIGHT;
      container.innerHTML = '<div class="virtual-spacer" style="height:' + totalHeight + 'px"></div><div class="visible-area" id="visibleArea"></div>';
      container.style.position = 'relative';

      function onScroll() {
        const scrollTop = container.scrollTop;
        const viewHeight = container.clientHeight;
        const startIdx = Math.max(0, Math.floor(scrollTop / ITEM_HEIGHT) - OVERSCAN);
        const endIdx = Math.min(filteredEntries.length, Math.ceil((scrollTop + viewHeight) / ITEM_HEIGHT) + OVERSCAN);

        const visibleArea = document.getElementById('visibleArea');
        visibleArea.style.top = (startIdx * ITEM_HEIGHT) + 'px';
        visibleArea.innerHTML = filteredEntries.slice(startIdx, endIdx).map(renderTombstone).join('');
      }

      container.addEventListener('scroll', onScroll);
      onScroll();
    }

    // 渲染清理建议
    function renderCleanup() {
      const section = document.getElementById('cleanupSection');
      const c = DATA.cleanup;
      let html = '';

      if (c.safe.length > 0) {
        html += '<h3 style="color:#4caf50">🟢 可安全删除 (' + c.safe.length + ')</h3>';
        html += '<ul class="cleanup-section">' + c.safe.slice(0, 20).map(i =>
          '<li><strong>' + escHtml(i.name) + '</strong> — ' + escHtml(i.file) + ' (' + i.lineCount + ' 行)' +
          (i.confidenceReason ? ' [' + (CONFIDENCE_REASON_NAMES[i.confidenceReason] || i.confidenceReason) + ']' : '') +
          '</li>'
        ).join('') + '</ul>';
      }

      if (c.review.length > 0) {
        html += '<h3 style="color:#f57c00">🟡 建议审查 (' + c.review.length + ')</h3>';
        html += '<ul class="cleanup-section">' + c.review.slice(0, 20).map(i =>
          '<li><strong>' + escHtml(i.name) + '</strong> — ' + escHtml(i.file) + ' (' + i.lineCount + ' 行)</li>'
        ).join('') + '</ul>';
      }

      if (c.cautious.length > 0) {
        html += '<h3 style="color:#e94560">🔴 谨慎处理 (' + c.cautious.length + ')</h3>';
        html += '<ul class="cleanup-section">' + c.cautious.slice(0, 20).map(i =>
          '<li><strong>' + escHtml(i.name) + '</strong> — ' + escHtml(i.file) + ' (' + i.lineCount + ' 行)</li>'
        ).join('') + '</ul>';
      }

      section.innerHTML = html;
    }

    // 导出功能 (14.8)
    function exportCsv() {
      const headers = ['ID','类型','名称','文件','起始行','结束行','行数','置信度','置信原因','作者','存活天数'];
      const rows = filteredEntries.map(e => [
        e.id, TYPE_NAMES[e.type] || e.type, e.name, e.file,
        e.startLine, e.endLine, e.lineCount,
        e.confidence === 'high' ? '高' : '中',
        CONFIDENCE_REASON_NAMES[e.confidenceReason] || e.confidenceReason || '',
        e.trace?.author || '',
        e.trace?.lifespanDays || 0,
      ]);
      const csv = [headers, ...rows].map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\\n');
      downloadFile('deadcode-report.csv', csv, 'text/csv');
    }

    function exportJson() {
      const json = JSON.stringify(filteredEntries, null, 2);
      downloadFile('deadcode-report.json', json, 'application/json');
    }

    function downloadFile(name, content, type) {
      const blob = new Blob([content], { type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    // 工具函数
    function escHtml(s) {
      return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }
    function formatDate(d) {
      if (!d) return '未知';
      try { return new Date(d).toISOString().split('T')[0]; } catch { return d; }
    }

    // 绑定事件
    function init() {
      renderStats();
      initAuthorFilter();
      loadUrlParams();
      renderCleanup();
      applyFilters();

      ['filterConfidence','filterType','filterAuthor','filterMinDays','filterMaxDays','searchInput'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', applyFilters);
      });

      const sortBtn = document.getElementById('sortDirBtn');
      if (sortBtn) sortBtn.addEventListener('click', () => {
        sortDir *= -1;
        sortBtn.textContent = sortDir > 0 ? '↑' : '↓';
        applyFilters();
      });

      const sortSelect = document.getElementById('sortBy');
      if (sortSelect) sortSelect.addEventListener('change', (e) => {
        sortField = e.target.value;
        applyFilters();
      });

      const csvBtn = document.getElementById('exportCsvBtn');
      if (csvBtn) csvBtn.addEventListener('click', exportCsv);

      const jsonBtn = document.getElementById('exportJsonBtn');
      if (jsonBtn) jsonBtn.addEventListener('click', exportJson);
    }

    init();
  </script>
</body>
</html>`;
}
