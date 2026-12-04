/**
 * Vocabulary Notebook & Flashcard Self-Test View (js/views/vocab.js)
 * Features:
 * - Search & filter vocab cards (all / learning / mastered)
 * - Displays word, phonetic, inline editable meaning, source exam link & original sentence with highlighted word
 * - Auto-enriches words saved without meaning using built-in CET-4 dictionary
 * - "遮罩自测模式" (Flashcard / blur meaning & tap to reveal + mark mastered / review again)
 * - Quick manual add-word bar
 */

import {
  addVocab,
  loadState,
  removeVocab,
  updateVocab,
} from '../store.js';
import { ensureDictLoaded, lookupWord } from '../dict.js';

let _vocabStylesInjected = false;

function injectVocabStyles() {
  if (_vocabStylesInjected || typeof document === 'undefined') return;
  _vocabStylesInjected = true;
  const style = document.createElement('style');
  style.id = 'cet4-vocab-styles';
  style.textContent = `
    .vocab-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
    }
    @media (max-width: 820px) {
      .vocab-grid {
        grid-template-columns: 1fr;
      }
    }
    .vocab-word-title {
      font-size: 1.25rem;
      font-weight: 800;
      letter-spacing: -0.01em;
      color: var(--text-primary);
    }
    .vocab-phonetic {
      font-family: var(--font-mono);
      font-size: 0.86rem;
      color: var(--text-muted);
    }
    .vocab-sentence {
      padding: 10px 12px;
      border-radius: var(--radius-sm);
      background: var(--bg-paper);
      border: 1px solid var(--border-subtle);
      font-family: var(--font-serif);
      font-size: 0.96rem;
      line-height: 1.65;
      color: var(--text-secondary);
    }
    .vocab-sentence mark {
      background: var(--highlight-bg);
      color: var(--text-primary);
      padding: 0 3px;
      border-radius: 3px;
      font-weight: 700;
    }
    .vocab-blur-box {
      position: relative;
      padding: 18px 20px;
      border-radius: var(--radius-md);
      background: var(--bg-surface-2);
      border: 1.5px dashed var(--border-default);
      text-align: center;
      cursor: pointer;
      min-height: 82px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: all var(--transition-fast);
    }
    .vocab-blur-box:hover {
      border-color: var(--accent);
      background: var(--accent-soft);
    }
    .vocab-blur-text {
      font-size: 1.12rem;
      font-weight: 600;
      color: var(--text-primary);
      transition: filter 0.2s ease, opacity 0.2s ease;
    }
    .vocab-blur-box.is-masked .vocab-blur-text {
      filter: blur(8px);
      user-select: none;
      opacity: 0.45;
    }
    .vocab-flashcard {
      max-width: 680px;
      margin: 0 auto;
      padding: 28px 24px;
    }
  `;
  document.head.appendChild(style);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightWordInSentence(sentence, word) {
  const safeSentence = escapeHtml(sentence || '');
  const cleanWord = String(word || '').trim();
  if (!safeSentence || !cleanWord) return safeSentence;
  try {
    const re = new RegExp(`\\b(${escapeRegex(cleanWord)}[a-zA-Z]*)\\b`, 'gi');
    return safeSentence.replace(re, '<mark>$1</mark>');
  } catch {
    return safeSentence;
  }
}

export async function renderVocabView(containerEl, ctx = {}) {
  injectVocabStyles();
  const { navigate, showToast, refreshHeader } = ctx;

  // Ensure dictionary is ready so any strict-mode saved words get enriched automatically
  await ensureDictLoaded().catch(() => {});

  // Auto-fill missing phonetic/meaning from dictionary when opening vocab book
  const initialState = loadState();
  for (const v of initialState.vocab || []) {
    if (!v.meaning || !v.phonetic) {
      const hit = lookupWord(v.word);
      if (hit) {
        updateVocab(v.word, {
          phonetic: v.phonetic || hit.phonetic,
          meaning: v.meaning || hit.meaning,
          base: v.base || hit.base,
        });
      }
    }
  }

  let viewMode = 'list'; // 'list' | 'selftest'
  let filterStatus = 'all'; // 'all' | 'learning' | 'mastered'
  let searchQuery = '';
  let cardIndex = 0;
  let cardRevealed = false;
  let deckOrder = [];

  function getFilteredVocab() {
    const st = loadState();
    const list = Array.isArray(st.vocab) ? st.vocab : [];
    return list.filter((v) => {
      if (filterStatus === 'learning' && v.mastered) return false;
      if (filterStatus === 'mastered' && !v.mastered) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${v.word} ${v.base || ''} ${v.meaning || ''} ${v.sentence || ''} ${v.paperTitle || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function rebuildDeck(shuffle = false) {
    const list = getFilteredVocab();
    deckOrder = list.map((v) => v.word);
    if (shuffle) {
      for (let i = deckOrder.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deckOrder[i], deckOrder[j]] = [deckOrder[j], deckOrder[i]];
      }
    }
    cardIndex = 0;
    cardRevealed = false;
  }

  function render() {
    const st = loadState();
    const allVocab = st.vocab || [];
    const masteredCount = allVocab.filter((v) => v.mastered).length;
    const learningCount = allVocab.length - masteredCount;
    const filtered = getFilteredVocab();

    containerEl.innerHTML = `
      <div class="page-container">
        <div class="page-header">
          <div>
            <h1 class="page-title">真题生词本</h1>
            <p class="page-subtitle">
              共收藏 <strong>${allVocab.length}</strong> 词 · 待复习 <strong>${learningCount}</strong> 词 · 已掌握 <strong>${masteredCount}</strong> 词
            </p>
          </div>
          <div class="tabs" role="tablist">
            <button type="button" class="tab-btn ${viewMode === 'list' ? 'active' : ''}" data-vc-mode="list">📋 词汇列表</button>
            <button type="button" class="tab-btn ${viewMode === 'selftest' ? 'active' : ''}" data-vc-mode="selftest">🃏 遮罩自测模式</button>
          </div>
        </div>

        <!-- Quick add word bar -->
        <form class="card card-compact row-wrap" id="vc-add-form" style="margin-bottom:16px;">
          <input type="text" class="input" id="vc-new-word" placeholder="快速查词并加入生词本（输入英文单词，如 acquire）..." style="flex:1 1 220px;" />
          <input type="text" class="input" id="vc-new-meaning" placeholder="自定义释义（留空自动查词典）" style="flex:1 1 200px;" />
          <button type="submit" class="btn btn-primary">+ 加入生词本</button>
        </form>

        <div class="row-between" style="margin-bottom:16px;">
          <div class="row-wrap">
            <button type="button" class="btn btn-sm ${filterStatus === 'all' ? 'btn-primary' : 'btn-ghost'}" data-vc-filter="all">全部 (${allVocab.length})</button>
            <button type="button" class="btn btn-sm ${filterStatus === 'learning' ? 'btn-primary' : 'btn-ghost'}" data-vc-filter="learning">待复习 (${learningCount})</button>
            <button type="button" class="btn btn-sm ${filterStatus === 'mastered' ? 'btn-primary' : 'btn-ghost'}" data-vc-filter="mastered">已掌握 (${masteredCount})</button>
          </div>
          <input
            type="search"
            class="input"
            id="vc-search"
            value="${escapeHtml(searchQuery)}"
            placeholder="搜索单词、释义、原句或套卷..."
            style="max-width:280px;"
          />
        </div>

        <div id="vc-content">
          ${viewMode === 'list' ? renderListHtml(filtered, allVocab.length) : renderSelfTestHtml(filtered)}
        </div>
      </div>
    `;

    bindEvents(filtered);
  }

  function renderListHtml(filtered, totalCount) {
    if (filtered.length === 0) {
      return `
        <div class="card empty-state">
          <div class="empty-state-icon">📚</div>
          <h3 class="card-title">${totalCount === 0 ? '生词本还是空的' : '没有匹配的生词'}</h3>
          <p class="text-muted">${
            totalCount === 0
              ? '刷真题或复盘解析时，点击任意英文单词即可一键收入生词本，并自动保存原句与套卷出处。'
              : '试试切换筛选状态或调整搜索关键词。'
          }</p>
        </div>
      `;
    }

    return `
      <div class="vocab-grid">
        ${filtered
          .map(
            (v) => `
              <div class="card card-compact stack-sm" data-vocab-word="${escapeHtml(v.word)}">
                <div class="row-between">
                  <div class="row-wrap" style="gap:8px; align-items:baseline;">
                    <span class="vocab-word-title">${escapeHtml(v.word)}</span>
                    ${v.phonetic ? `<span class="vocab-phonetic">${escapeHtml(v.phonetic)}</span>` : ''}
                    ${v.mastered ? `<span class="badge badge-success">已掌握</span>` : ''}
                  </div>
                  <div class="row" style="gap:4px;">
                    <button
                      type="button"
                      class="btn btn-sm ${v.mastered ? 'btn-ghost' : 'btn-secondary'}"
                      data-act="toggle-master"
                      data-word="${escapeHtml(v.word)}"
                    >${v.mastered ? '取消掌握' : '✓ 掌握'}</button>
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost text-danger"
                      data-act="delete-word"
                      data-word="${escapeHtml(v.word)}"
                      title="删除生词"
                    >🗑</button>
                  </div>
                </div>

                <div class="form-group">
                  <input
                    type="text"
                    class="input"
                    style="min-height:38px; padding:6px 10px; font-size:0.9rem;"
                    data-meaning-input="${escapeHtml(v.word)}"
                    value="${escapeHtml(v.meaning || '')}"
                    placeholder="点击填写或修改中文释义（失焦自动保存）..."
                  />
                </div>

                ${
                  v.sentence
                    ? `<div class="vocab-sentence">${highlightWordInSentence(v.sentence, v.word)}</div>`
                    : ''
                }

                <div class="row-between" style="font-size:0.8rem;">
                  <span class="text-muted">
                    ${
                      v.paperTitle || v.paperId
                        ? `出处：${escapeHtml(v.paperTitle || v.paperId)}`
                        : '手动添加'
                    }
                  </span>
                  ${
                    v.paperId
                      ? `<button type="button" class="btn btn-ghost btn-sm" style="min-height:28px; padding:0 8px;" data-act="goto-paper" data-paper-id="${escapeHtml(v.paperId)}">查看原卷 →</button>`
                      : ''
                  }
                </div>
              </div>
            `
          )
          .join('')}
      </div>
    `;
  }

  function renderSelfTestHtml(filtered) {
    if (filtered.length === 0) {
      return `
        <div class="card empty-state">
          <div class="empty-state-icon">🃏</div>
          <h3 class="card-title">当前筛选下没有可自测的生词</h3>
          <p class="text-muted">先在真题阅读/听力中收藏生词，或切回「全部」查看已掌握词汇。</p>
        </div>
      `;
    }

    // Keep deck aligned with filtered items
    const byWord = new Map(filtered.map((v) => [v.word, v]));
    const activeDeck = deckOrder.filter((w) => byWord.has(w));
    for (const v of filtered) {
      if (!activeDeck.includes(v.word)) activeDeck.push(v.word);
    }
    deckOrder = activeDeck;
    if (cardIndex >= deckOrder.length) cardIndex = 0;

    const current = byWord.get(deckOrder[cardIndex]) || filtered[0];

    return `
      <div class="card vocab-flashcard stack">
        <div class="row-between">
          <span class="badge badge-primary">自测进度 ${cardIndex + 1} / ${deckOrder.length}</span>
          <div class="row" style="gap:6px;">
            <button type="button" class="btn btn-ghost btn-sm" id="vc-shuffle">🔀 随机乱序</button>
            ${current.mastered ? `<span class="badge badge-success">已掌握</span>` : `<span class="badge badge-warning">待复习</span>`}
          </div>
        </div>

        <div style="text-align:center; padding:12px 0;">
          <div style="font-size:2.1rem; font-weight:800; letter-spacing:-0.02em;">${escapeHtml(current.word)}</div>
          ${current.phonetic ? `<div class="vocab-phonetic" style="font-size:1rem; margin-top:4px;">${escapeHtml(current.phonetic)}</div>` : ''}
        </div>

        ${
          current.sentence
            ? `<div class="vocab-sentence">${highlightWordInSentence(current.sentence, current.word)}</div>`
            : ''
        }

        <div class="vocab-blur-box ${cardRevealed ? '' : 'is-masked'}" id="vc-reveal-box" role="button" tabindex="0">
          <div class="vocab-blur-text">${escapeHtml(current.meaning || '（暂无释义，可切回列表编辑补充）')}</div>
          <div class="text-muted" style="font-size:0.8rem;">${cardRevealed ? '点击再次遮罩' : '👀 点击揭晓中文释义'}</div>
        </div>

        ${
          current.paperTitle
            ? `<div class="text-muted" style="text-align:center; font-size:0.82rem;">真题出处：${escapeHtml(current.paperTitle)}</div>`
            : ''
        }

        <div class="row-between" style="margin-top:6px;">
          <button type="button" class="btn btn-ghost" id="vc-prev" ${deckOrder.length <= 1 ? 'disabled' : ''}>← 上一词</button>
          <div class="row-wrap">
            <button type="button" class="btn btn-secondary" id="vc-unsure">😅 还不熟，继续练</button>
            <button type="button" class="btn btn-success" id="vc-know">✅ 记住了（标为掌握）</button>
          </div>
          <button type="button" class="btn btn-ghost" id="vc-next" ${deckOrder.length <= 1 ? 'disabled' : ''}>下一词 →</button>
        </div>
      </div>
    `;
  }

  function bindEvents(filtered) {
    containerEl.querySelectorAll('[data-vc-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        viewMode = btn.dataset.vcMode;
        if (viewMode === 'selftest') rebuildDeck(false);
        render();
      });
    });

    containerEl.querySelectorAll('[data-vc-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterStatus = btn.dataset.vcFilter;
        cardIndex = 0;
        cardRevealed = false;
        render();
      });
    });

    const searchEl = containerEl.querySelector('#vc-search');
    searchEl?.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      cardIndex = 0;
      cardRevealed = false;
      render();
      const nextInput = containerEl.querySelector('#vc-search');
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(searchQuery.length, searchQuery.length);
      }
    });

    containerEl.querySelector('#vc-add-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const wordEl = containerEl.querySelector('#vc-new-word');
      const meanEl = containerEl.querySelector('#vc-new-meaning');
      const raw = (wordEl?.value || '').trim();
      if (!raw) return;
      const hit = lookupWord(raw);
      addVocab({
        word: hit?.word || raw,
        base: hit?.base || raw.toLowerCase(),
        phonetic: hit?.phonetic || '',
        meaning: (meanEl?.value || '').trim() || hit?.meaning || '',
        sentence: '',
        paperId: '',
        paperTitle: '',
      });
      showToast?.(`已将「${raw}」加入生词本`, 'success', 1800);
      refreshHeader?.();
      render();
    });

    const contentEl = containerEl.querySelector('#vc-content');
    contentEl?.addEventListener('click', (e) => {
      const btn = e.target.closest?.('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const word = btn.dataset.word;

      if (act === 'delete-word' && word) {
        removeVocab(word);
        showToast?.(`已删除「${word}」`, 'info', 1600);
        refreshHeader?.();
        render();
      } else if (act === 'toggle-master' && word) {
        const cur = loadState().vocab.find((v) => v.word.toLowerCase() === word.toLowerCase());
        updateVocab(word, { mastered: !cur?.mastered });
        render();
      } else if (act === 'goto-paper') {
        navigate?.('review', { paperId: btn.dataset.paperId });
      }
    });

    // Save edited meaning inline on blur or Enter
    contentEl?.addEventListener(
      'blur',
      (e) => {
        const inp = e.target.closest?.('[data-meaning-input]');
        if (!inp) return;
        updateVocab(inp.dataset.meaningInput, { meaning: inp.value.trim() });
      },
      true
    );
    contentEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches?.('[data-meaning-input]')) {
        e.target.blur();
        showToast?.('释义已更新', 'success', 1400);
      }
    });

    // Self-test flashcard events
    if (viewMode === 'selftest' && filtered.length > 0) {
      const revealBox = containerEl.querySelector('#vc-reveal-box');
      const toggleReveal = () => {
        cardRevealed = !cardRevealed;
        render();
      };
      revealBox?.addEventListener('click', toggleReveal);
      revealBox?.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          toggleReveal();
        }
      });

      containerEl.querySelector('#vc-shuffle')?.addEventListener('click', () => {
        rebuildDeck(true);
        showToast?.('已随机打乱自测顺序', 'info', 1500);
        render();
      });

      containerEl.querySelector('#vc-prev')?.addEventListener('click', () => {
        cardIndex = (cardIndex - 1 + deckOrder.length) % deckOrder.length;
        cardRevealed = false;
        render();
      });

      containerEl.querySelector('#vc-next')?.addEventListener('click', () => {
        cardIndex = (cardIndex + 1) % deckOrder.length;
        cardRevealed = false;
        render();
      });

      containerEl.querySelector('#vc-unsure')?.addEventListener('click', () => {
        const w = deckOrder[cardIndex];
        if (w) updateVocab(w, { mastered: false });
        cardIndex = (cardIndex + 1) % Math.max(1, deckOrder.length);
        cardRevealed = false;
        render();
      });

      containerEl.querySelector('#vc-know')?.addEventListener('click', () => {
        const w = deckOrder[cardIndex];
        if (w) updateVocab(w, { mastered: true });
        showToast?.(`已将「${w}」标为掌握`, 'success', 1500);
        cardIndex = (cardIndex + 1) % Math.max(1, deckOrder.length);
        cardRevealed = false;
        render();
      });
    }
  }

  render();
  return () => {};
}
