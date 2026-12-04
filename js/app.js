/**
 * CET-4 Hub — Main SPA Entry Point & Router
 * Pure ES Modules, zero external dependencies.
 */

import { loadState, saveState } from './store.js';
import { ensureDictLoaded } from './dict.js';
import { renderDashboardView } from './views/dashboard.js';
import { renderExamView } from './views/exam.js';
import { renderReviewView } from './views/review.js';
import { renderMistakesView } from './views/mistakes.js';
import { renderVocabView } from './views/vocab.js';
import { renderSettingsView } from './views/settings.js';

const THEMES = ['light', 'sepia', 'dark'];
const THEME_META = {
  light: { label: '浅色', icon: '☀️' },
  sepia: { label: '暖纸', icon: '📜' },
  dark: { label: '深色', icon: '🌙' },
};

const FONT_SIZES = ['sm', 'md', 'lg', 'xl'];
const FONT_LABELS = { sm: '小', md: '中', lg: '大', xl: '特大' };

const ROUTES = {
  dashboard: { label: '首页看板', render: renderDashboardView },
  exam: { label: '刷题模考', render: renderExamView },
  review: { label: '复盘解析', render: renderReviewView },
  mistakes: { label: '错题收藏', render: renderMistakesView },
  vocab: { label: '生词本', render: renderVocabView },
  settings: { label: '设置', render: renderSettingsView },
};

const appState = {
  manifest: null,
  paperCache: new Map(),
  currentRoute: 'dashboard',
  currentParams: {},
  currentCleanup: null,
  renderSeq: 0,
};

const headerEl = document.getElementById('app-header');
const mainEl = document.getElementById('app-main');
const toastRoot = document.getElementById('toast-root');
const modalRoot = document.getElementById('modal-root');

/* ==========================================================================
   Theme & Font Size Management
   ========================================================================== */

function applyTheme(theme, persist = true) {
  const valid = THEMES.includes(theme) ? theme : 'light';
  document.documentElement.dataset.theme = valid;
  if (persist) {
    const st = loadState();
    st.theme = valid;
    saveState();
  }
  refreshHeader();
}

function applyFontSize(size, persist = true) {
  const valid = FONT_SIZES.includes(size) ? size : 'md';
  document.documentElement.dataset.fontSize = valid;
  if (persist) {
    const st = loadState();
    st.fontSize = valid;
    saveState();
  }
  refreshHeader();
}

function cycleTheme() {
  const cur = document.documentElement.dataset.theme || 'light';
  const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
  applyTheme(next, true);
  showToast(`已切换至「${THEME_META[next].label}」主题`, 'info', 1800);
}

function stepFontSize(delta) {
  const cur = document.documentElement.dataset.fontSize || 'md';
  const idx = Math.max(0, FONT_SIZES.indexOf(cur));
  const nextIdx = Math.min(FONT_SIZES.length - 1, Math.max(0, idx + delta));
  const next = FONT_SIZES[nextIdx];
  if (next !== cur) {
    applyFontSize(next, true);
    showToast(`阅读字号：${FONT_LABELS[next]}`, 'info', 1500);
  }
}

/* ==========================================================================
   Toast Notifications
   ========================================================================== */

export function showToast(message, type = 'info', duration = 2800) {
  if (!toastRoot) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  toastRoot.appendChild(el);

  const remove = () => {
    if (!el.isConnected) return;
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'opacity 180ms ease, transform 180ms ease';
    setTimeout(() => el.remove(), 190);
  };

  el.addEventListener('click', remove);
  if (duration > 0) {
    setTimeout(remove, duration);
  }
}

/* ==========================================================================
   Data Loading (Manifest + Cached Papers)
   ========================================================================== */

async function loadManifest() {
  const res = await fetch('./data/manifest.json', { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`无法加载真题索引 (HTTP ${res.status})`);
  }
  const data = await res.json();
  if (!data || !Array.isArray(data.papers)) {
    throw new Error('manifest.json 格式无效：缺少 papers 数组');
  }
  // Sort newest first by year, month, set
  data.papers.sort((a, b) => {
    if (b.year !== a.year) return (b.year || 0) - (a.year || 0);
    if (b.month !== a.month) return (b.month || 0) - (a.month || 0);
    return (a.set || 0) - (b.set || 0);
  });
  return data;
}

async function loadPaper(paperId) {
  if (!paperId) throw new Error('缺少套卷 ID');
  if (appState.paperCache.has(paperId)) {
    return appState.paperCache.get(paperId);
  }
  const entry = appState.manifest?.papers?.find((p) => p.id === paperId);
  const relPath = entry?.dataPath ? `./${entry.dataPath.replace(/^\.?\//, '')}` : `./data/papers/${paperId}.json`;
  const res = await fetch(relPath, { cache: 'default' });
  if (!res.ok) {
    throw new Error(`无法加载套卷 ${paperId} (HTTP ${res.status})`);
  }
  const paper = await res.json();
  // Ensure audioPath resolves cleanly even if omitted in paper JSON
  if (!paper.audioPath && entry?.audioPath) {
    paper.audioPath = entry.audioPath;
  }
  appState.paperCache.set(paperId, paper);
  return paper;
}

/* ==========================================================================
   Header Rendering
   ========================================================================== */

function refreshHeader() {
  if (!headerEl) return;
  const st = loadState();
  const mistakeCount = Object.keys(st.mistakes || {}).length + Object.keys(st.bookmarks || {}).length;
  const vocabCount = Array.isArray(st.vocab) ? st.vocab.length : 0;
  const theme = document.documentElement.dataset.theme || st.theme || 'light';
  const fontSize = document.documentElement.dataset.fontSize || st.fontSize || 'md';
  const themeInfo = THEME_META[theme] || THEME_META.light;

  const isNavActive = (route) => {
    if (appState.currentRoute === route) return true;
    if (route === 'dashboard' && (appState.currentRoute === 'exam' || appState.currentRoute === 'review')) {
      return false;
    }
    return false;
  };

  headerEl.innerHTML = `
    <div class="header-inner">
      <button type="button" class="brand-btn" data-nav="dashboard" aria-label="返回首页看板">
        <span class="brand-mark">4级</span>
        <span class="brand-title">CET-4 真题研习社</span>
        <span class="brand-sub">模考 · 精听 · 复盘</span>
      </button>

      <nav class="header-nav" aria-label="主导航">
        <button type="button" class="nav-item ${isNavActive('dashboard') ? 'active' : ''}" data-nav="dashboard">
          首页看板
        </button>
        <button type="button" class="nav-item ${isNavActive('mistakes') ? 'active' : ''}" data-nav="mistakes">
          错题收藏
          ${mistakeCount > 0 ? `<span class="nav-count">${mistakeCount}</span>` : ''}
        </button>
        <button type="button" class="nav-item ${isNavActive('vocab') ? 'active' : ''}" data-nav="vocab">
          生词本
          ${vocabCount > 0 ? `<span class="nav-count">${vocabCount}</span>` : ''}
        </button>
        <button type="button" class="nav-item ${isNavActive('settings') ? 'active' : ''}" data-nav="settings">
          设置
        </button>
      </nav>

      <div class="header-tools">
        <button type="button" class="icon-tool-btn" id="hdr-font-dec" title="缩小阅读字号" aria-label="缩小阅读字号" ${fontSize === 'sm' ? 'disabled' : ''}>
          A-
        </button>
        <button type="button" class="icon-tool-btn" id="hdr-font-inc" title="放大阅读字号" aria-label="放大阅读字号" ${fontSize === 'xl' ? 'disabled' : ''}>
          A+
        </button>
        <button type="button" class="icon-tool-btn" id="hdr-theme-btn" title="切换阅读主题（浅色/暖纸/深色）" aria-label="切换阅读主题">
          <span>${themeInfo.icon}</span>
          <span class="icon-tool-label">${themeInfo.label}</span>
        </button>
      </div>
    </div>
  `;

  headerEl.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-nav');
      if (target) navigate(target);
    });
  });

  headerEl.querySelector('#hdr-theme-btn')?.addEventListener('click', cycleTheme);
  headerEl.querySelector('#hdr-font-dec')?.addEventListener('click', () => stepFontSize(-1));
  headerEl.querySelector('#hdr-font-inc')?.addEventListener('click', () => stepFontSize(1));
}

/* ==========================================================================
   Hash URL Sync & Router
   ========================================================================== */

function buildHash(route, params = {}) {
  const qs = new URLSearchParams();
  const serializableKeys = ['paperId', 'mode', 'section', 'attemptId', 'resume'];
  for (const k of serializableKeys) {
    if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
      qs.set(k, String(params[k]));
    }
  }
  const qStr = qs.toString();
  return `#/${route}${qStr ? `?${qStr}` : ''}`;
}

function parseHash() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '');
  if (!raw) return { route: 'dashboard', params: {} };
  const [pathPart, queryPart] = raw.split('?');
  const route = ROUTES[pathPart] ? pathPart : 'dashboard';
  const params = {};
  if (queryPart) {
    const qs = new URLSearchParams(queryPart);
    for (const [k, v] of qs.entries()) {
      params[k] = v;
    }
  }
  return { route, params };
}

function runCurrentCleanup() {
  if (typeof appState.currentCleanup === 'function') {
    try {
      appState.currentCleanup();
    } catch (err) {
      console.warn('View cleanup error:', err);
    }
  }
  appState.currentCleanup = null;
  // Clear any dangling modals or word popovers when switching views
  if (modalRoot) modalRoot.innerHTML = '';
  document.querySelectorAll('.word-popover').forEach((el) => el.remove());
}

export async function navigate(route, params = {}, opts = {}) {
  const targetRoute = ROUTES[route] ? route : 'dashboard';
  const seq = ++appState.renderSeq;

  runCurrentCleanup();
  appState.currentRoute = targetRoute;
  appState.currentParams = params || {};

  if (!opts.skipHash) {
    const nextHash = buildHash(targetRoute, params);
    if (window.location.hash !== nextHash) {
      window.history.pushState(null, '', nextHash);
    }
  }

  refreshHeader();
  window.scrollTo({ top: 0, behavior: 'instant' });

  // Resolve paper & attempt seamlessly when navigating to review or exam
  let resolvedPaper = params.paper || null;
  let resolvedAttempt = params.attempt || null;

  try {
    if (targetRoute === 'review') {
      const st = loadState();
      const historyList = Array.isArray(st.history) ? st.history : [];
      if (!resolvedAttempt && params.attemptId) {
        resolvedAttempt = historyList.find((a) => a.id === params.attemptId) || null;
      }
      if (!resolvedAttempt && params.paperId) {
        for (let i = historyList.length - 1; i >= 0; i--) {
          if (historyList[i]?.paperId === params.paperId) {
            resolvedAttempt = historyList[i];
            break;
          }
        }
      }
      if (!resolvedAttempt && historyList.length > 0) {
        resolvedAttempt = historyList[historyList.length - 1];
      }
      const pId = resolvedPaper?.id || params.paperId || resolvedAttempt?.paperId;
      if (!resolvedPaper && pId) {
        mainEl.innerHTML = `
          <div class="loading-screen">
            <div class="spinner" aria-hidden="true"></div>
            <p class="text-muted">正在加载套卷解析数据…</p>
          </div>
        `;
        resolvedPaper = await loadPaper(pId);
      }
    } else if (targetRoute === 'exam') {
      const pId = resolvedPaper?.id || params.paperId || appState.manifest?.papers?.[0]?.id;
      if (!resolvedPaper && pId) {
        mainEl.innerHTML = `
          <div class="loading-screen">
            <div class="spinner" aria-hidden="true"></div>
            <p class="text-muted">正在载入真题试卷…</p>
          </div>
        `;
        resolvedPaper = await loadPaper(pId);
      }
    }

    // Abort if a newer navigation superseded this one
    if (seq !== appState.renderSeq) return;

    const ctx = {
      manifest: appState.manifest,
      loadPaper,
      navigate: (r, p) => navigate(r, p),
      showToast,
      refreshHeader,
      onThemeChange: (t) => applyTheme(t, true),
      onFontSizeChange: (s) => applyFontSize(s, true),
      params: { ...params },
      paper: resolvedPaper,
      attempt: resolvedAttempt,
    };

    mainEl.innerHTML = '';
    const maybeCleanup = await ROUTES[targetRoute].render(mainEl, ctx);
    if (seq === appState.renderSeq && typeof maybeCleanup === 'function') {
      appState.currentCleanup = maybeCleanup;
    }
  } catch (err) {
    if (seq !== appState.renderSeq) return;
    console.error(`Failed to render route "${targetRoute}":`, err);
    mainEl.innerHTML = `
      <div class="page-container narrow">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title text-danger">页面加载遇到问题</h2>
          </div>
          <p class="text-secondary">${escapeHtml(err?.message || String(err))}</p>
          <div class="card-footer">
            <button type="button" class="btn btn-primary" id="err-back-home">返回首页看板</button>
          </div>
        </div>
      </div>
    `;
    mainEl.querySelector('#err-back-home')?.addEventListener('click', () => navigate('dashboard'));
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ==========================================================================
   Bootstrap
   ========================================================================== */

async function bootstrap() {
  const st = loadState();
  applyTheme(st.theme || 'light', false);
  applyFontSize(st.fontSize || 'md', false);

  try {
    appState.manifest = await loadManifest();
  } catch (err) {
    console.error('Manifest load failed:', err);
    refreshHeader();
    mainEl.innerHTML = `
      <div class="page-container narrow">
        <div class="card">
          <h2 class="card-title text-danger">无法加载真题目录 (data/manifest.json)</h2>
          <p class="text-secondary">${escapeHtml(err.message)}</p>
          <p class="text-muted">提示：请通过本地静态服务器（如 <code>python -m http.server</code>）或 GitHub Pages 访问，直接双击本地 HTML 文件会受到浏览器 ES Module 安全策略限制。</p>
          <div class="card-footer">
            <button type="button" class="btn btn-primary" id="retry-manifest">重新加载</button>
          </div>
        </div>
      </div>
    `;
    mainEl.querySelector('#retry-manifest')?.addEventListener('click', () => bootstrap());
    return;
  }

  // Warm up dictionary lazily in the background without blocking first render
  ensureDictLoaded().catch(() => {});

  window.addEventListener('hashchange', () => {
    const parsed = parseHash();
    navigate(parsed.route, parsed.params, { skipHash: true });
  });

  const initial = parseHash();
  await navigate(initial.route, initial.params, { skipHash: true });
}

bootstrap();
