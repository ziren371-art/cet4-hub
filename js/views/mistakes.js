/**
 * Mistakes & Bookmarks View (js/views/mistakes.js)
 * Features:
 * - Tabs: 错题本 (mistakes) & 疑难收藏夹 (bookmarks)
 * - Filter by question type (all / listening / cloze / matching / careful) + search
 * - Inline redo practice mode (hide answer until user selects an option)
 * - Personal mistake note editor (persisted via updateMistakeNote / updateBookmarkNote)
 * - Mark-as-mastered removal & jump to full paper review
 */

import {
  loadState,
  removeMistake,
  toggleBookmark,
  updateBookmarkNote,
  updateMistakeNote,
} from '../store.js';
import { attachWordPopover } from '../dict.js';
import { renderFriendlyAnalysis } from './review.js';

const TYPE_LABELS = {
  all: '全部题型',
  listening: '听力',
  cloze: '选词填空',
  matching: '长篇匹配',
  careful: '仔细阅读',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMistakesView(containerEl, ctx = {}) {
  const { navigate, showToast, refreshHeader } = ctx;

  let activeTab = 'mistakes'; // 'mistakes' | 'bookmarks'
  let typeFilter = 'all';
  let searchQuery = '';
  let redoMode = false;
  const redoSelections = new Map(); // qKey -> chosen letter
  const revealedKeys = new Set();
  let detachPopover = null;

  const cleanupPopover = () => {
    if (detachPopover) {
      detachPopover();
      detachPopover = null;
    }
  };

  function getItemsForTab(tab) {
    const state = loadState();
    const map = tab === 'mistakes' ? (state.mistakes || {}) : (state.bookmarks || {});
    return Object.entries(map)
      .map(([qKey, item]) => ({
        qKey,
        ...(item || {}),
        stem: item?.stem || item?.questionText || `第 ${item?.num ?? '?'} 题`,
        correctAnswer: String(item?.correctAnswer ?? item?.answer ?? '').trim().toUpperCase(),
        type: item?.type || 'other',
      }))
      .sort((a, b) => String(b.updatedAt || b.addedAt || '').localeCompare(String(a.updatedAt || a.addedAt || '')));
  }

  function render() {
    cleanupPopover();
    const state = loadState();
    const mistakesCount = Object.keys(state.mistakes || {}).length;
    const bookmarksCount = Object.keys(state.bookmarks || {}).length;

    const allItems = getItemsForTab(activeTab);
    const filtered = allItems.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${item.paperTitle || ''} ${item.stem || ''} ${item.analysis || ''} ${item.note || ''} Q${item.num || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const pendingFriendlyMounts = [];

    containerEl.innerHTML = `
      <div class="page-container narrow">
        <div class="page-header">
          <div>
            <h1 class="page-title">错题本与疑难收藏</h1>
            <p class="page-subtitle">聚焦薄弱题型，支持在线遮蔽重做、保姆级解析、错因笔记与掌握移出。</p>
          </div>
          <button type="button" class="btn ${redoMode ? 'btn-primary' : 'btn-secondary'}" id="mk-toggle-redo">
            ${redoMode ? '✓ 退出重刷模式' : '🔄 开启重刷自测模式'}
          </button>
        </div>

        <div class="row-between" style="margin-bottom:14px;">
          <div class="tabs" role="tablist">
            <button type="button" class="tab-btn ${activeTab === 'mistakes' ? 'active' : ''}" data-mk-tab="mistakes">
              ❌ 错题本 <span class="badge">${mistakesCount}</span>
            </button>
            <button type="button" class="tab-btn ${activeTab === 'bookmarks' ? 'active' : ''}" data-mk-tab="bookmarks">
              ⭐ 疑难收藏夹 <span class="badge">${bookmarksCount}</span>
            </button>
          </div>
          <input
            type="search"
            class="input"
            id="mk-search"
            value="${escapeHtml(searchQuery)}"
            placeholder="搜索题干、套卷、解析或笔记..."
            style="max-width:280px;"
          />
        </div>

        <div class="row-wrap" style="margin-bottom:16px;">
          ${Object.entries(TYPE_LABELS)
            .map(
              ([key, label]) => `
                <button
                  type="button"
                  class="btn btn-sm ${typeFilter === key ? 'btn-primary' : 'btn-ghost'}"
                  data-mk-type="${key}"
                >${label}</button>
              `
            )
            .join('')}
        </div>

        <div id="mk-list" class="stack">
          ${
            filtered.length === 0
              ? `
                <div class="card empty-state">
                  <div class="empty-state-icon">${activeTab === 'mistakes' ? '🎯' : '⭐'}</div>
                  <h3 class="card-title">${
                    allItems.length === 0
                      ? activeTab === 'mistakes'
                        ? '暂无错题记录'
                        : '暂无疑难收藏题'
                      : '当前筛选条件下没有匹配题目'
                  }</h3>
                  <p class="text-muted">${
                    allItems.length === 0
                      ? '做完模拟考后错题会自动收入此处，做题时点击题号旁的星标可收藏疑难题。'
                      : '尝试切换题型筛选或清空搜索关键词。'
                  }</p>
                  <button type="button" class="btn btn-primary" id="mk-go-home" style="margin-top:12px;">前往首页刷题</button>
                </div>
              `
              : filtered.map((item, idx) => renderItemCard(item, idx, pendingFriendlyMounts)).join('')
          }
        </div>
      </div>
    `;

    for (const m of pendingFriendlyMounts) {
      const mount = containerEl.querySelector(`#${m.mountId}`);
      if (mount) {
        renderFriendlyAnalysis(mount, m.questionData, {
          paperId: m.paperId,
          paperTitle: m.paperTitle,
          navigate,
          showToast,
          refreshHeader,
          compact: true,
        });
      }
    }

    bindEvents();
    const listEl = containerEl.querySelector('#mk-list');
    if (listEl) {
      detachPopover = attachWordPopover(listEl, { mode: 'open' });
    }
  }

  function renderItemCard(item, idx, pendingFriendlyMounts) {
    const qKey = item.qKey;
    const picked = redoSelections.get(qKey) || '';
    const isRevealed = !redoMode || Boolean(picked) || revealedKeys.has(qKey);
    const hasOptions = item.options && typeof item.options === 'object' && Object.keys(item.options).length > 0;
    const typeLabel = TYPE_LABELS[item.type] || '真题';
    const mountId = `mk-fa-${idx}`;

    if (isRevealed) {
      pendingFriendlyMounts.push({
        mountId,
        paperId: item.paperId || '',
        paperTitle: item.paperTitle || '',
        questionData: {
          num: item.num,
          type: item.type,
          stem: item.stem,
          options: item.options || null,
          answer: item.correctAnswer,
          userAnswer: redoMode ? picked : item.userAnswer || '',
          analysis: item.analysis || '',
          analysisStructured: item.analysisStructured || null,
          evidenceText: item.evidenceQuote || '',
        },
      });
    }

    return `
      <div class="q-card" data-qkey="${escapeHtml(qKey)}">
        <div class="q-card-header">
          <div class="row-wrap" style="gap:6px;">
            <span class="q-num">Q${escapeHtml(item.num ?? '?')}</span>
            <span class="badge badge-primary">${escapeHtml(typeLabel)}</span>
            ${item.paperTitle ? `<span class="tag">${escapeHtml(item.paperTitle)}</span>` : ''}
            ${activeTab === 'mistakes' && item.wrongCount ? `<span class="badge badge-danger">错 ${item.wrongCount} 次</span>` : ''}
          </div>
          <div class="row-wrap" style="gap:6px;">
            ${
              item.paperId
                ? `<button type="button" class="btn btn-ghost btn-sm" data-act="open-review" data-paper-id="${escapeHtml(item.paperId)}">查看整卷</button>`
                : ''
            }
            <button type="button" class="btn btn-sm ${activeTab === 'mistakes' ? 'btn-success' : 'btn-danger'}" data-act="remove" data-qkey="${escapeHtml(qKey)}">
              ${activeTab === 'mistakes' ? '✓ 已掌握移出' : '取消收藏'}
            </button>
          </div>
        </div>

        <div class="q-stem" style="margin-bottom:12px;">${escapeHtml(item.stem)}</div>

        ${
          hasOptions
            ? `
              <div class="option-list" style="margin-bottom:12px;">
                ${Object.entries(item.options)
                  .slice(0, 15)
                  .map(([letter, text]) => {
                    const L = letter.toUpperCase();
                    let cls = '';
                    if (isRevealed) {
                      if (L === item.correctAnswer) cls = 'correct';
                      else if (redoMode && L === picked && picked !== item.correctAnswer) cls = 'wrong';
                      else if (!redoMode && L === String(item.userAnswer || '').toUpperCase() && L !== item.correctAnswer) cls = 'wrong';
                    }
                    return `
                      <div class="option-row ${cls}">
                        <button
                          type="button"
                          class="option-main-btn"
                          data-act="pick-option"
                          data-qkey="${escapeHtml(qKey)}"
                          data-letter="${escapeHtml(L)}"
                          ${!redoMode ? 'disabled style="cursor:default; opacity:1;"' : ''}
                        >
                          <span class="option-letter">${escapeHtml(L)}</span>
                          <span class="option-text">${escapeHtml(text)}</span>
                        </button>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
            : redoMode && !isRevealed
            ? `
              <div style="margin-bottom:12px;">
                <button type="button" class="btn btn-secondary btn-sm" data-act="reveal" data-qkey="${escapeHtml(qKey)}">👀 核对答案与解析</button>
              </div>
            `
            : ''
        }

        ${
          isRevealed
            ? `
              <div class="row-wrap" style="gap:8px; margin-bottom:8px;" data-no-dict="1">
                <span class="badge badge-success">正确答案：${escapeHtml(item.correctAnswer || '见整卷解析')}</span>
                ${
                  redoMode && picked
                    ? `<span class="badge ${picked === item.correctAnswer ? 'badge-success' : 'badge-danger'}">本次重做：${escapeHtml(picked)} ${picked === item.correctAnswer ? '✓ 正确' : '✗ 仍需巩固'}</span>`
                    : item.userAnswer
                    ? `<span class="badge badge-danger">上次误选：${escapeHtml(item.userAnswer)}</span>`
                    : ''
                }
              </div>
              <div id="${mountId}"></div>
            `
            : `<div class="text-muted" style="font-size:0.86rem; margin-bottom:10px;">🔄 重刷模式：请先作答，选后即刻核对答案与保姆级解析。</div>`
        }

        <div class="form-group" style="margin-top:12px;" data-no-dict="1">
          <div class="row-between">
            <label class="form-label">错因 / 个人复盘笔记</label>
            <button type="button" class="btn btn-ghost btn-sm" data-act="save-note" data-qkey="${escapeHtml(qKey)}">保存笔记</button>
          </div>
          <textarea
            class="textarea"
            rows="2"
            style="min-height:68px; font-family:var(--font-sans); font-size:0.9rem;"
            data-note-input="${escapeHtml(qKey)}"
            placeholder="记下为什么做错（如：转折词 but 后漏听、同义替换没认出、生词干扰）..."
          >${escapeHtml(item.note || '')}</textarea>
        </div>
      </div>
    `;
  }

  function bindEvents() {
    containerEl.querySelector('#mk-go-home')?.addEventListener('click', () => navigate?.('dashboard'));

    containerEl.querySelector('#mk-toggle-redo')?.addEventListener('click', () => {
      redoMode = !redoMode;
      redoSelections.clear();
      revealedKeys.clear();
      render();
    });

    containerEl.querySelectorAll('[data-mk-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.mkTab;
        render();
      });
    });

    containerEl.querySelectorAll('[data-mk-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        typeFilter = btn.dataset.mkType;
        render();
      });
    });

    const searchEl = containerEl.querySelector('#mk-search');
    searchEl?.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      render();
      // Restore focus & caret to search box
      const nextInput = containerEl.querySelector('#mk-search');
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(searchQuery.length, searchQuery.length);
      }
    });

    const listEl = containerEl.querySelector('#mk-list');
    listEl?.addEventListener('click', (e) => {
      const btn = e.target.closest?.('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const qKey = btn.dataset.qkey;

      if (act === 'open-review') {
        navigate?.('review', { paperId: btn.dataset.paperId });
      } else if (act === 'remove' && qKey) {
        if (activeTab === 'mistakes') {
          removeMistake(qKey);
          showToast?.('已标为掌握并从错题本移出', 'success', 2000);
        } else {
          toggleBookmark(qKey);
          showToast?.('已移出疑难收藏夹', 'info', 2000);
        }
        refreshHeader?.();
        render();
      } else if (act === 'pick-option' && qKey && redoMode) {
        redoSelections.set(qKey, btn.dataset.letter);
        render();
      } else if (act === 'reveal' && qKey) {
        revealedKeys.add(qKey);
        render();
      } else if (act === 'save-note' && qKey) {
        const ta = containerEl.querySelector(`[data-note-input="${CSS.escape(qKey)}"]`);
        const val = ta ? ta.value : '';
        if (activeTab === 'mistakes') updateMistakeNote(qKey, val);
        else updateBookmarkNote(qKey, val);
        showToast?.('笔记已保存', 'success', 1600);
      }
    });

    // Auto-save notes on blur
    listEl?.addEventListener(
      'blur',
      (e) => {
        const ta = e.target.closest?.('[data-note-input]');
        if (!ta) return;
        const qKey = ta.dataset.noteInput;
        if (activeTab === 'mistakes') updateMistakeNote(qKey, ta.value);
        else updateBookmarkNote(qKey, ta.value);
      },
      true
    );
  }

  render();

  return () => {
    cleanupPopover();
  };
}
