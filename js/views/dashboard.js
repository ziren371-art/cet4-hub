/**
 * CET-4 Hub — Dashboard View
 * Quick-start random mock exam (unattempted priority), year-grouped paper picker,
 * section practice launcher, scalable 710-scale trend chart (handles 15+ attempts),
 * per-section accuracy bars, weakest-area callout, active draft resume,
 * expandable recent history & searchable/filterable 10-year paper library.
 */

import { loadState, clearDraft, getPaperStatus } from '../store.js';
import { computeDashboardStats } from '../scoring.js';

const SECTION_CARDS = [
  {
    id: 'listening',
    icon: '🎧',
    title: '听力理解',
    range: 'Q1–25 · 35%',
    desc: '新闻 / 长对话 / 短文听力',
  },
  {
    id: 'cloze',
    icon: '🧩',
    title: '选词填空',
    range: 'Q26–35 · 5%',
    desc: '15 选 10 词库点选训练',
  },
  {
    id: 'matching',
    icon: '🔎',
    title: '长篇匹配',
    range: 'Q36–45 · 10%',
    desc: '分栏信息定位与速读',
  },
  {
    id: 'careful',
    icon: '📖',
    title: '仔细阅读',
    range: 'Q46–55 · 20%',
    desc: '2 篇深度理解与排除法',
  },
  {
    id: 'writing_translation',
    icon: '✍️',
    title: '写作与翻译',
    range: 'Part I & IV · 30%',
    desc: '字数监控与范文精析',
  },
];

const TYPE_LABELS = {
  listening: '听力理解 (Q1–25)',
  cloze: '选词填空 (Q26–35)',
  matching: '长篇匹配 (Q36–45)',
  careful: '仔细阅读 (Q46–55)',
};

const INITIAL_LIBRARY_LIMIT = 12;
const INITIAL_HISTORY_LIMIT = 6;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatShortDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}-${dd}`;
}

function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

function pickRandomPaperInfo(papers) {
  if (!papers || papers.length === 0) {
    return { paper: null, allDone: false, unattemptedCount: 0 };
  }
  const unattempted = papers.filter((p) => {
    const st = getPaperStatus(p.id);
    return !st || !st.done;
  });
  const untouched = unattempted.filter((p) => !getPaperStatus(p.id)?.inProgress);
  const pool = untouched.length > 0 ? untouched : unattempted.length > 0 ? unattempted : papers;
  const picked = pool[Math.floor(Math.random() * pool.length)];
  return {
    paper: picked,
    allDone: unattempted.length === 0,
    unattemptedCount: unattempted.length,
  };
}

function buildGroupedPaperOptions(papers, selectedPaperId, yearFilter = 'all') {
  const list =
    yearFilter !== 'all'
      ? papers.filter((p) => String(p.year) === String(yearFilter))
      : papers;

  if (list.length === 0) {
    return '<option value="">当前年份暂无可用真题</option>';
  }

  const byYear = new Map();
  for (const p of list) {
    const y = p.year || '其他';
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(p);
  }

  const sortedYears = [...byYear.keys()].sort((a, b) => Number(b) - Number(a));
  return sortedYears
    .map((year) => {
      const groupPapers = byYear.get(year);
      const opts = groupPapers
        .map((p) => {
          const st = getPaperStatus(p.id);
          const statusSuffix = st?.done
            ? `已做 · ${Math.round(st.bestScore || 0)}分`
            : st?.inProgress
            ? '进行中'
            : '未做';
          return `<option value="${escapeHtml(p.id)}" ${p.id === selectedPaperId ? 'selected' : ''}>${escapeHtml(
            p.title
          )} · ${statusSuffix}</option>`;
        })
        .join('');
      const label = typeof year === 'number' || /^\d{4}$/.test(String(year))
        ? `${year} 年 (${groupPapers.length} 套)`
        : `${year} (${groupPapers.length} 套)`;
      return `<optgroup label="${escapeHtml(label)}">${opts}</optgroup>`;
    })
    .join('');
}

function normalizeAccuracyEntry(entry) {
  if (entry === null || entry === undefined) {
    return { accuracy: null, correct: 0, total: 0 };
  }
  if (typeof entry === 'number') {
    return { accuracy: Number.isFinite(entry) ? Math.round(entry) : null, correct: 0, total: 1 };
  }
  const total = Number(entry.total || 0);
  const correct = Number(entry.correct || 0);
  const acc =
    entry.accuracy !== null && entry.accuracy !== undefined && Number.isFinite(Number(entry.accuracy))
      ? Math.round(Number(entry.accuracy))
      : total > 0
      ? Math.round((correct / total) * 100)
      : null;
  return { accuracy: acc, correct, total };
}

function buildTrendChartSvg(trend) {
  if (!Array.isArray(trend) || trend.length === 0) {
    return `
      <div class="empty-state" style="padding: 28px 12px;">
        <div class="empty-state-icon">📈</div>
        <div>完成首套模考后，这里将展示你的 710 分制成绩走势与 425 及格线对照。</div>
      </div>
    `;
  }

  // Support dense histories (up to 20 points cleanly with adaptive SVG width)
  const points = trend.slice(-20);
  const padL = 44;
  const padR = 26;
  const padT = 22;
  const padB = 34;
  const W = Math.max(640, padL + padR + Math.max(0, points.length - 1) * 48);
  const H = 224;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const dense = points.length > 12;

  const yFor = (score) => {
    const clamped = Math.max(0, Math.min(710, Number(score) || 0));
    return padT + plotH - (clamped / 710) * plotH;
  };

  const xFor = (idx) => {
    if (points.length === 1) return padL + plotW / 2;
    return padL + (idx / (points.length - 1)) * plotW;
  };

  const gridScores = [0, 300, 425, 550, 710];
  const gridLines = gridScores
    .map((sc) => {
      const y = yFor(sc).toFixed(1);
      const isPass = sc === 425;
      return `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}"
          stroke="${isPass ? 'var(--chart-pass)' : 'var(--chart-grid)'}"
          stroke-width="${isPass ? '1.6' : '1'}"
          ${isPass ? 'stroke-dasharray="6 4"' : ''} />
        <text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end"
          fill="${isPass ? 'var(--chart-pass)' : 'var(--text-muted)'}"
          font-size="11" font-weight="${isPass ? '700' : '500'}"
          font-family="var(--font-mono)">${sc}</text>
      `;
    })
    .join('');

  const coords = points.map((pt, idx) => {
    const score = Number(pt.score ?? pt.total710 ?? 0);
    return {
      x: xFor(idx),
      y: yFor(score),
      score: Math.round(score),
      date: formatShortDate(pt.date || pt.timestamp),
      title: pt.paperTitle || pt.paperId || '',
      attemptId: pt.attemptId || pt.id || '',
      paperId: pt.paperId || '',
    };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  const dotsHtml = coords
    .map((c, idx) => {
      const showDateLabel = !dense || idx === 0 || idx === coords.length - 1 || idx % 2 === 0;
      return `
      <g class="trend-point" data-attempt-id="${escapeHtml(c.attemptId)}" data-paper-id="${escapeHtml(c.paperId)}" style="cursor:pointer;">
        <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="12" fill="transparent"></circle>
        <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${dense ? '4.2' : '5'}"
          fill="${c.score >= 425 ? 'var(--success)' : 'var(--accent)'}"
          stroke="var(--bg-surface)" stroke-width="2"></circle>
        <text x="${c.x.toFixed(1)}" y="${(c.y - 9).toFixed(1)}" text-anchor="middle"
          fill="var(--text-primary)" font-size="${dense ? '10' : '11'}" font-weight="700" font-family="var(--font-mono)">${c.score}</text>
        ${
          showDateLabel
            ? `<text x="${c.x.toFixed(1)}" y="${H - 10}" text-anchor="middle"
                fill="var(--text-muted)" font-size="10" font-family="var(--font-mono)">${escapeHtml(c.date)}</text>`
            : ''
        }
        <title>${escapeHtml(c.title)} · ${c.score} 分 (${escapeHtml(c.date)})</title>
      </g>
    `;
    })
    .join('');

  return `
    <div class="chart-wrap">
      <svg class="chart-svg" style="${dense ? `min-width: ${W}px;` : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="710分制成绩走势图">
        <defs>
          <linearGradient id="scoreAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.24" />
            <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        ${gridLines}
        ${areaPath ? `<path d="${areaPath}" fill="url(#scoreAreaGrad)" />` : ''}
        ${coords.length > 1 ? `<path d="${linePath}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />` : ''}
        ${dotsHtml}
      </svg>
    </div>
  `;
}

export function renderDashboardView(containerEl, ctx) {
  const { manifest, navigate, showToast, refreshHeader } = ctx;
  const papers = manifest?.papers || [];
  const state = loadState();
  const history = Array.isArray(state.history) ? state.history : [];
  const recentHistory = [...history].sort(
    (a, b) => new Date(b?.timestamp || 0) - new Date(a?.timestamp || 0)
  );
  const drafts = state.drafts && typeof state.drafts === 'object' ? state.drafts : {};
  const stats = computeDashboardStats(history, manifest);

  // Filter & expansion states
  let pickerYearFilter = 'all';
  let filterYear = 'all';
  let filterStatus = 'all';
  let searchQuery = '';
  let libraryExpanded = false;
  let historyExpanded = false;

  const draftEntries = Object.entries(drafts)
    .filter(([, d]) => d && d.paperId)
    .sort((a, b) => new Date(b[1].updatedAt || 0) - new Date(a[1].updatedAt || 0));

  const years = [...new Set(papers.map((p) => p.year).filter(Boolean))].sort((a, b) => b - a);
  const yearRangeLabel =
    years.length > 1 ? `${years[years.length - 1]}–${years[0]}` : years.length === 1 ? `${years[0]}` : '';

  const initialPick = pickRandomPaperInfo(papers);
  let selectedPaperId = (initialPick.paper || papers[0])?.id || '';

  const weakKey =
    typeof stats.weakestType === 'string'
      ? stats.weakestType
      : stats.weakestType?.type || null;

  const accuracyRowsHtml = ['listening', 'cloze', 'matching', 'careful']
    .map((key) => {
      const info = normalizeAccuracyEntry(stats.typeAccuracy?.[key]);
      const pct = info.accuracy;
      const barClass =
        pct === null ? '' : pct >= 75 ? 'success' : pct >= 55 ? 'warning' : 'danger';
      return `
        <div class="stack-sm" style="gap: 5px;">
          <div class="row-between" style="font-size: 0.88rem;">
            <span style="font-weight: 600;">${TYPE_LABELS[key]}</span>
            <span class="font-mono text-secondary">
              ${pct !== null ? `<strong>${pct}%</strong>` : '暂无数据'}
              ${info.total > 0 ? `<span class="text-muted"> (${info.correct}/${info.total})</span>` : ''}
            </span>
          </div>
          <div class="progress-bar">
            <div class="progress-bar-fill ${barClass}" style="width: ${pct ?? 0}%;"></div>
          </div>
        </div>
      `;
    })
    .join('');

  const weaknessCalloutHtml =
    weakKey && TYPE_LABELS[weakKey]
      ? `
        <div class="weakness-callout">
          <div>
            <div style="font-weight: 700; color: var(--warning);">💡 薄弱项提醒：${TYPE_LABELS[weakKey]}</div>
            <div class="text-secondary" style="font-size: 0.86rem;">
              当前该题型正确率最低，建议优先做 1–2 组专项刷题并配合错题本精析。
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-practice-weakest" data-section="${escapeHtml(weakKey)}">
            去专项强化 →
          </button>
        </div>
      `
      : '';

  const draftBannerHtml =
    draftEntries.length > 0
      ? (() => {
          const [draftKey, draft] = draftEntries[0];
          const paperMeta = papers.find((p) => p.id === draft.paperId);
          const modeLabel =
            draft.mode === 'practice'
              ? `专项刷题 · ${SECTION_CARDS.find((s) => s.id === draft.section)?.title || draft.section || ''}`
              : draft.mode === 'free'
              ? '宽松模拟考'
              : '标准仿真模考';
          return `
            <div class="card card-compact" style="border-color: var(--accent-border); background: var(--accent-soft);">
              <div class="row-between">
                <div>
                  <div class="row-wrap" style="gap: 8px;">
                    <span class="badge badge-primary">有未完成的作答草稿</span>
                    <strong>${escapeHtml(paperMeta?.title || draft.paperTitle || draft.paperId)}</strong>
                    <span class="tag">${escapeHtml(modeLabel)}</span>
                  </div>
                  <div class="text-secondary" style="font-size: 0.84rem; margin-top: 4px;">
                    上次自动保存：${escapeHtml(formatDateTime(draft.updatedAt))}
                  </div>
                </div>
                <div class="row-wrap">
                  <button type="button" class="btn btn-primary btn-sm" id="btn-resume-draft"
                    data-paper-id="${escapeHtml(draft.paperId)}"
                    data-mode="${escapeHtml(draft.mode || 'strict')}"
                    data-section="${escapeHtml(draft.section || '')}">
                    继续作答
                  </button>
                  <button type="button" class="btn btn-ghost btn-sm" id="btn-discard-draft" data-draft-key="${escapeHtml(draftKey)}">
                    放弃草稿
                  </button>
                </div>
              </div>
            </div>
          `;
        })()
      : '';

  const trendCount = Array.isArray(stats.scoreTrend) ? stats.scoreTrend.length : 0;

  containerEl.innerHTML = `
    <div class="page-container stack-lg">
      ${draftBannerHtml}

      <!-- Hero Quick-Start Section -->
      <section class="card hero-card">
        <div class="row-between" style="align-items: flex-start;">
          <div style="max-width: 660px;">
            <div class="row-wrap" style="gap: 8px; margin-bottom: 8px;">
              <span class="badge badge-primary">CET-4 历年真题库</span>
              <span class="badge">收录 ${papers.length} 套真题${yearRangeLabel ? ` · ${yearRangeLabel}` : ''}</span>
              ${
                initialPick.unattemptedCount > 0
                  ? `<span class="badge badge-success">待刷 ${initialPick.unattemptedCount} 套</span>`
                  : papers.length > 0
                  ? `<span class="badge badge-success">✓ 全部刷完</span>`
                  : ''
              }
            </div>
            <h1 class="page-title" style="font-size: 1.65rem;">随时开启一场仿真四级模考</h1>
            <p class="page-subtitle" style="font-size: 0.94rem; margin-top: 6px; color: var(--text-secondary);">
              还原 125 分钟真实考场节奏（写作 30m → 听力锁控 25m → 阅读翻译 70m），支持 iPad/PC 分栏阅读、排除法划线、生词防剧透收藏与 710 分精确估分。
            </p>
          </div>
          <div class="row-wrap">
            <button type="button" class="btn btn-primary btn-lg" id="btn-random-mock" ${papers.length === 0 ? 'disabled' : ''}>
              🎲 随机抽一套模考
            </button>
          </div>
        </div>

        <div class="stack-sm" style="margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--border-subtle);">
          ${
            years.length > 2
              ? `
            <div class="row-wrap" style="gap: 8px;">
              <span class="form-label" style="font-size: 0.82rem; white-space: nowrap;">快速按年定位：</span>
              <div class="year-pills" id="picker-year-pills" role="group" aria-label="按年份快速筛选套卷选择器">
                <button type="button" class="year-pill active" data-picker-year="all">全部 (${papers.length})</button>
                ${years
                  .map((y) => `<button type="button" class="year-pill" data-picker-year="${y}">${y}</button>`)
                  .join('')}
              </div>
            </div>
          `
              : ''
          }
          <div class="row-wrap">
            <div style="flex: 1; min-width: 240px;">
              <label for="dash-paper-select" class="form-label" style="display:block; margin-bottom: 6px;">或指定真题套卷（按年份分组）：</label>
              <select id="dash-paper-select" class="select" aria-label="选择真题套卷">
                ${buildGroupedPaperOptions(papers, selectedPaperId, pickerYearFilter)}
              </select>
            </div>
            <div class="row-wrap" style="align-self: flex-end;">
              <button type="button" class="btn btn-primary" id="btn-start-selected-mock" ${papers.length === 0 ? 'disabled' : ''}>
                开始模拟考
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Section Practice Launcher -->
      <section class="stack-sm">
        <div class="row-between">
          <div>
            <h2 class="card-title">专项刷题入口</h2>
            <p class="page-subtitle">针对单个题型集中突破，每题支持保姆级解析、中英译文切换与精听复盘（使用上方所选套卷）</p>
          </div>
        </div>
        <div class="section-launcher-grid">
          ${SECTION_CARDS.map(
            (s) => `
            <button type="button" class="section-tile" data-launch-section="${escapeHtml(s.id)}" ${papers.length === 0 ? 'disabled' : ''}>
              <span class="section-tile-icon" aria-hidden="true">${s.icon}</span>
              <span class="section-tile-title">${s.title}</span>
              <span class="badge">${s.range}</span>
              <span class="section-tile-meta">${s.desc}</span>
            </button>
          `
          ).join('')}
        </div>
      </section>

      <!-- Stats Overview -->
      <section class="stat-grid" aria-label="备考核心指标">
        <div class="stat-card">
          <span class="stat-label">已完成套数</span>
          <span class="stat-value">${stats.completedPapers ?? 0}<span style="font-size: 1rem; font-weight: 500; color: var(--text-muted);"> / ${stats.totalPapers ?? papers.length}</span></span>
          <span class="stat-sub">累计练习 ${stats.totalAttempts ?? history.length} 次</span>
        </div>
        <div class="stat-card">
          <span class="stat-label">累计刷题量</span>
          <span class="stat-value">${stats.totalQuestions ?? 0}</span>
          <span class="stat-sub">覆盖客观题与主观写作翻译</span>
        </div>
        <div class="stat-card">
          <span class="stat-label">710 估算均分</span>
          <span class="stat-value ${stats.avgScore >= 425 ? 'text-success' : ''}">${stats.avgScore ? Math.round(stats.avgScore) : '--'}</span>
          <span class="stat-sub">及格目标线：425 分</span>
        </div>
        <div class="stat-card">
          <span class="stat-label">历史最高分</span>
          <span class="stat-value ${stats.bestScore >= 425 ? 'text-success' : ''}">${stats.bestScore ? Math.round(stats.bestScore) : '--'}</span>
          <span class="stat-sub">${stats.bestScore >= 425 ? '已稳定突破 425 及格线 🎉' : '继续保持刷题节奏'}</span>
        </div>
      </section>

      <!-- Trend Chart & Accuracy Breakdown -->
      <section class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">710 分制成绩走势</h2>
              ${trendCount > 0 ? `<p class="page-subtitle">展示最近 ${Math.min(trendCount, 20)} 次完整模考记录（点击节点可复盘）</p>` : ''}
            </div>
            <span class="badge badge-success">虚线 = 425 及格线</span>
          </div>
          ${buildTrendChartSvg(stats.scoreTrend)}
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">各题型正确率分析</h2>
            <span class="tag">客观题统计</span>
          </div>
          <div class="stack" style="gap: 14px;">
            ${accuracyRowsHtml}
          </div>
          ${weaknessCalloutHtml}
        </div>
      </section>

      <!-- Recent Attempts -->
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">最近作答记录</h2>
          <span class="text-muted" style="font-size: 0.85rem;">共 ${history.length} 条记录</span>
        </div>
        <div id="recent-attempts-list" class="stack-sm"></div>
      </section>

      <!-- Full Paper Library -->
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">全部真题库</h2>
            <p class="page-subtitle">支持按年份、关键词与完成状态快速定位历年真题</p>
          </div>
          <span class="badge" id="lib-count-badge">共 ${papers.length} 套</span>
        </div>

        <div class="lib-controls">
          <input type="search" id="lib-search-input" class="input lib-search-input"
            placeholder="搜索年份、月份或套数（如 2023、12月、第2套）…" aria-label="搜索真题套卷" />
          <select id="lib-year-filter" class="select" style="width: auto; min-width: 118px; min-height: 40px;" aria-label="按年份筛选">
            <option value="all">全部年份</option>
            ${years.map((y) => `<option value="${y}">${y} 年</option>`).join('')}
          </select>
          <div class="tabs" role="tablist" aria-label="按状态筛选">
            <button type="button" class="tab-btn active" data-lib-status="all">全部</button>
            <button type="button" class="tab-btn" data-lib-status="undone">未做</button>
            <button type="button" class="tab-btn" data-lib-status="done">已完成</button>
          </div>
        </div>

        ${
          years.length > 2
            ? `
          <div class="year-pills" id="lib-year-pills" style="margin-bottom: 14px;" role="group" aria-label="真题库年份快捷筛选">
            <button type="button" class="year-pill active" data-lib-year-pill="all">全部</button>
            ${years.map((y) => `<button type="button" class="year-pill" data-lib-year-pill="${y}">${y}</button>`).join('')}
          </div>
        `
            : ''
        }

        <div id="paper-library-list" class="stack-sm"></div>
      </section>
    </div>
  `;

  // Sync grouped paper selector + quick year pills
  const selectEl = containerEl.querySelector('#dash-paper-select');
  selectEl?.addEventListener('change', () => {
    selectedPaperId = selectEl.value;
  });

  containerEl.querySelectorAll('[data-picker-year]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pickerYearFilter = btn.getAttribute('data-picker-year') || 'all';
      containerEl.querySelectorAll('[data-picker-year]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      const subset =
        pickerYearFilter === 'all'
          ? papers
          : papers.filter((p) => String(p.year) === String(pickerYearFilter));
      if (!subset.some((p) => p.id === selectedPaperId)) {
        selectedPaperId = (pickRandomPaperInfo(subset).paper || subset[0])?.id || '';
      }
      if (selectEl) {
        selectEl.innerHTML = buildGroupedPaperOptions(papers, selectedPaperId, pickerYearFilter);
        selectedPaperId = selectEl.value;
      }
    });
  });

  // Random Mock Exam (prioritizing unattempted across entire corpus)
  containerEl.querySelector('#btn-random-mock')?.addEventListener('click', () => {
    const info = pickRandomPaperInfo(papers);
    if (!info.paper) return;
    if (info.allDone) {
      showToast(
        `🎉 全部 ${papers.length} 套真题已完成！本次随机抽取重刷：${info.paper.title}`,
        'success',
        3200
      );
    } else {
      showToast(
        `已从未做题库（剩余 ${info.unattemptedCount} 套）抽选：${info.paper.title}`,
        'info',
        2400
      );
    }
    navigate('exam', { paperId: info.paper.id, mode: 'strict' });
  });

  // Selected Paper Mock Exam
  containerEl.querySelector('#btn-start-selected-mock')?.addEventListener('click', () => {
    const pid = selectEl?.value || selectedPaperId || papers[0]?.id;
    if (!pid) return;
    navigate('exam', { paperId: pid, mode: 'strict' });
  });

  // Section Practice Tiles (uses currently selected paper in grouped dropdown)
  containerEl.querySelectorAll('[data-launch-section]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const section = btn.getAttribute('data-launch-section');
      const pid = selectEl?.value || selectedPaperId || papers[0]?.id;
      if (!pid || !section) return;
      navigate('exam', { paperId: pid, mode: 'practice', section });
    });
  });

  // Weakest-area practice CTA
  containerEl.querySelector('#btn-practice-weakest')?.addEventListener('click', (e) => {
    const section = e.currentTarget.getAttribute('data-section');
    const picked = pickRandomPaperInfo(papers).paper || papers[0];
    if (!picked || !section) return;
    navigate('exam', { paperId: picked.id, mode: 'practice', section });
  });

  // Draft Resume / Discard
  containerEl.querySelector('#btn-resume-draft')?.addEventListener('click', (e) => {
    const btn = e.currentTarget;
    navigate('exam', {
      paperId: btn.getAttribute('data-paper-id'),
      mode: btn.getAttribute('data-mode') || 'strict',
      section: btn.getAttribute('data-section') || '',
      resume: '1',
    });
  });

  containerEl.querySelector('#btn-discard-draft')?.addEventListener('click', (e) => {
    const key = e.currentTarget.getAttribute('data-draft-key');
    if (key) {
      clearDraft(key);
      showToast('已清除未完成草稿', 'info');
      refreshHeader();
      renderDashboardView(containerEl, ctx);
    }
  });

  // Trend chart point click -> open Review
  containerEl.querySelectorAll('.trend-point').forEach((g) => {
    g.addEventListener('click', () => {
      const attemptId = g.getAttribute('data-attempt-id');
      const paperId = g.getAttribute('data-paper-id');
      if (attemptId || paperId) {
        navigate('review', { attemptId, paperId });
      }
    });
  });

  // Render Recent Attempts with expand toggle for 15+ histories
  const recentHost = containerEl.querySelector('#recent-attempts-list');
  function renderRecentAttempts() {
    if (!recentHost) return;
    if (recentHistory.length === 0) {
      recentHost.innerHTML = `<div class="empty-state" style="padding: 24px 12px;">还没有交卷记录，点击上方「随机抽一套模考」开启第一场实战吧。</div>`;
      return;
    }

    const visible = historyExpanded ? recentHistory : recentHistory.slice(0, INITIAL_HISTORY_LIMIT);
    const rowsHtml = visible
      .map((att) => {
        const sc = Math.round(att.score?.total710 ?? 0);
        const passed = sc >= 425;
        const modeText =
          att.mode === 'practice'
            ? `专项·${SECTION_CARDS.find((s) => s.id === att.section)?.title || att.section || ''}`
            : att.mode === 'free'
            ? '宽松模考'
            : '标准仿真';
        const correct = att.score?.correctCount ?? 0;
        const totalObj = att.score?.totalObjective ?? 55;
        return `
          <div class="paper-row">
            <div>
              <div class="row-wrap" style="gap: 8px;">
                <strong>${escapeHtml(att.paperTitle || att.paperId)}</strong>
                <span class="tag">${escapeHtml(modeText)}</span>
                ${
                  att.mode !== 'practice'
                    ? `<span class="badge ${passed ? 'badge-success' : 'badge-warning'}">${sc} / 710 ${passed ? '过线' : '冲刺中'}</span>`
                    : `<span class="badge badge-primary">客观题 ${correct}/${totalObj}</span>`
                }
              </div>
              <div class="text-muted" style="font-size: 0.82rem; margin-top: 3px;">
                ${escapeHtml(formatDateTime(att.timestamp))} · 客观题正确 ${correct}/${totalObj}
              </div>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" data-open-review="${escapeHtml(att.id)}" data-paper-id="${escapeHtml(att.paperId)}">
              查看复盘
            </button>
          </div>
        `;
      })
      .join('');

    const expandHtml =
      recentHistory.length > INITIAL_HISTORY_LIMIT
        ? `<div class="list-expand-bar">
            <button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-history">
              ${historyExpanded ? '收起历史记录' : `展开全部 ${recentHistory.length} 条记录`}
            </button>
          </div>`
        : '';

    recentHost.innerHTML = rowsHtml + expandHtml;

    recentHost.querySelectorAll('[data-open-review]').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigate('review', {
          attemptId: btn.getAttribute('data-open-review'),
          paperId: btn.getAttribute('data-paper-id'),
        });
      });
    });

    recentHost.querySelector('#btn-toggle-history')?.addEventListener('click', () => {
      historyExpanded = !historyExpanded;
      renderRecentAttempts();
    });
  }

  // Render Full Paper Library with search, year pills, status tabs & lazy expand
  const libListEl = containerEl.querySelector('#paper-library-list');
  const libCountBadge = containerEl.querySelector('#lib-count-badge');
  const libYearSelect = containerEl.querySelector('#lib-year-filter');

  function syncLibraryYearUI() {
    if (libYearSelect) libYearSelect.value = filterYear;
    containerEl.querySelectorAll('[data-lib-year-pill]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-lib-year-pill') === String(filterYear));
    });
  }

  function renderLibrary() {
    if (!libListEl) return;
    const q = searchQuery.trim().toLowerCase();
    const filtered = papers.filter((p) => {
      if (filterYear !== 'all' && String(p.year) !== String(filterYear)) return false;
      const st = getPaperStatus(p.id);
      if (filterStatus === 'done' && !st?.done) return false;
      if (filterStatus === 'undone' && st?.done) return false;
      if (q) {
        const hay = `${p.id || ''} ${p.title || ''} ${p.year || ''}年${p.month || ''}月 第${p.set || ''}套`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (libCountBadge) {
      libCountBadge.textContent =
        filtered.length === papers.length
          ? `共 ${papers.length} 套`
          : `筛选 ${filtered.length} / ${papers.length} 套`;
    }

    if (filtered.length === 0) {
      libListEl.innerHTML = `<div class="empty-state" style="padding: 24px 12px;">当前筛选条件下暂无套卷。</div>`;
      return;
    }

    const shouldPaginate = !libraryExpanded && !q && filterYear === 'all' && filtered.length > INITIAL_LIBRARY_LIMIT;
    const visible = shouldPaginate ? filtered.slice(0, INITIAL_LIBRARY_LIMIT) : filtered;

    const rowsHtml = visible
      .map((p) => {
        const st = getPaperStatus(p.id);
        const latestAttempt = recentHistory.find((a) => a.paperId === p.id);
        return `
          <div class="paper-row">
            <div>
              <div class="row-wrap" style="gap: 8px;">
                <strong>${escapeHtml(p.title)}</strong>
                ${
                  st?.done
                    ? `<span class="badge badge-success">已做 · ${Math.round(st.bestScore || 0)}分</span>`
                    : st?.inProgress
                    ? `<span class="badge badge-warning">进行中</span>`
                    : `<span class="badge">未做</span>`
                }
                ${p.audioPath ? `<span class="tag">🎧 ${p.sharedAudioFrom ? '共用音频' : '含听力'}</span>` : ''}
                ${p.hasDetailedAnalysis ? `<span class="tag">📝 含详析</span>` : ''}
              </div>
              <div class="text-muted" style="font-size: 0.82rem; margin-top: 3px;">
                ${p.year}年${p.month}月 · 第 ${p.set} 套 · 共 ${p.questionCount || 55} 道客观题 + 写作与翻译
              </div>
            </div>
            <div class="row-wrap">
              <button type="button" class="btn btn-primary btn-sm" data-lib-mock="${escapeHtml(p.id)}">模拟考</button>
              <button type="button" class="btn btn-ghost btn-sm" data-lib-practice="${escapeHtml(p.id)}">听力专项</button>
              ${
                latestAttempt
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-lib-review="${escapeHtml(latestAttempt.id)}" data-paper-id="${escapeHtml(p.id)}">复盘</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    const expandBtnHtml = shouldPaginate
      ? `<div class="list-expand-bar">
          <button type="button" class="btn btn-secondary" id="btn-expand-library">
            展开剩余 ${filtered.length - INITIAL_LIBRARY_LIMIT} 套真题（共 ${filtered.length} 套）
          </button>
        </div>`
      : libraryExpanded && !q && filterYear === 'all' && filtered.length > INITIAL_LIBRARY_LIMIT
      ? `<div class="list-expand-bar">
          <button type="button" class="btn btn-ghost btn-sm" id="btn-expand-library">
            收起真题列表
          </button>
        </div>`
      : '';

    libListEl.innerHTML = rowsHtml + expandBtnHtml;

    libListEl.querySelectorAll('[data-lib-mock]').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigate('exam', { paperId: btn.getAttribute('data-lib-mock'), mode: 'strict' });
      });
    });
    libListEl.querySelectorAll('[data-lib-practice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigate('exam', {
          paperId: btn.getAttribute('data-lib-practice'),
          mode: 'practice',
          section: 'listening',
        });
      });
    });
    libListEl.querySelectorAll('[data-lib-review]').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigate('review', {
          attemptId: btn.getAttribute('data-lib-review'),
          paperId: btn.getAttribute('data-paper-id'),
        });
      });
    });
    libListEl.querySelector('#btn-expand-library')?.addEventListener('click', () => {
      libraryExpanded = !libraryExpanded;
      renderLibrary();
    });
  }

  libYearSelect?.addEventListener('change', (e) => {
    filterYear = e.target.value;
    syncLibraryYearUI();
    renderLibrary();
  });

  containerEl.querySelectorAll('[data-lib-year-pill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterYear = btn.getAttribute('data-lib-year-pill') || 'all';
      syncLibraryYearUI();
      renderLibrary();
    });
  });

  containerEl.querySelector('#lib-search-input')?.addEventListener('input', (e) => {
    searchQuery = e.target.value || '';
    renderLibrary();
  });

  containerEl.querySelectorAll('[data-lib-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterStatus = btn.getAttribute('data-lib-status') || 'all';
      containerEl.querySelectorAll('[data-lib-status]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderLibrary();
    });
  });

  renderRecentAttempts();
  renderLibrary();
}
