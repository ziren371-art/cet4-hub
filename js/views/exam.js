/**
 * CET-4 Hub — Exam & Section Practice Engine
 * Supports:
 * - Mock Exam: `strict` (30m Writing -> 25m Locked Listening -> 70m Reading+Translation,
 *   anti-spoiler dictionary) vs `free` (125m pausable timer, free nav, open audio & dictionary)
 * - Section Practice: single section with immediate "查看解析" per question/group & open dictionary
 * - PC + iPad responsive split-pane with draggable divider (>=900px) & collapsible drawer (<900px)
 * - Tap-to-place Cloze word bank, MCQ strikethrough elimination, star/flag bookmarks, live word counters,
 *   auto-save draft resume, and clean submission to Review view.
 */

import {
  getDraft,
  saveDraft,
  clearDraft,
  recordAttempt,
  toggleBookmark,
  isBookmarked,
} from '../store.js';
import { scoreAttempt } from '../scoring.js';
import { attachWordPopover } from '../dict.js';
import { createAudioPlayer } from '../audio-player.js';
import { renderFriendlyAnalysis } from './review.js';

const ALL_TABS = [
  { id: 'writing', label: 'Part I 写作', short: '写作' },
  { id: 'listening', label: 'Part II 听力 (1-25)', short: '听力' },
  { id: 'cloze', label: '选词填空 (26-35)', short: '选词' },
  { id: 'matching', label: '长篇匹配 (36-45)', short: '匹配' },
  { id: 'careful', label: '仔细阅读 (46-55)', short: '仔阅' },
  { id: 'translation', label: 'Part IV 翻译', short: '翻译' },
];

const SECTION_LABELS = {
  listening: '听力理解专项 (Q1–25)',
  cloze: '选词填空专项 (Q26–35)',
  matching: '长篇匹配专项 (Q36–45)',
  careful: '仔细阅读专项 (Q46–55)',
  writing_translation: '写作与翻译专项 (Part I & IV)',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatClock(totalSec) {
  const s = Math.max(0, Math.floor(totalSec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function countEnglishWords(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function getAllQuestionMetaMap(paper) {
  const map = new Map();
  // Listening Q1-25
  for (const sec of paper?.part2_listening?.sections || []) {
    for (const grp of sec.groups || []) {
      for (const q of grp.questions || []) {
        map.set(Number(q.num), {
          num: Number(q.num),
          type: 'listening',
          stem: q.prompt || `${grp.label || 'Listening'} - Question ${q.num}`,
          options: q.options || {},
          answer: q.answer || '',
          analysis: q.analysis || '',
        });
      }
    }
  }
  // Cloze Q26-35
  const wordBankMap = new Map(
    (paper?.part3_reading?.sectionA_cloze?.wordBank || []).map((w) => [w.letter, w])
  );
  for (const q of paper?.part3_reading?.sectionA_cloze?.questions || []) {
    const w = wordBankMap.get(q.answer);
    map.set(Number(q.num), {
      num: Number(q.num),
      type: 'cloze',
      stem: `选词填空第 ${q.num} 题${w ? ` (${w.letter}. ${w.word})` : ''}`,
      options: Object.fromEntries([...wordBankMap.entries()].map(([k, v]) => [k, v.word])),
      answer: q.answer || '',
      analysis: q.analysis || '',
    });
  }
  // Matching Q36-45
  for (const q of paper?.part3_reading?.sectionB_matching?.questions || []) {
    map.set(Number(q.num), {
      num: Number(q.num),
      type: 'matching',
      stem: q.statement || '',
      options: {},
      answer: q.answer || '',
      analysis: q.analysis || '',
    });
  }
  // Careful Q46-55
  for (const p of paper?.part3_reading?.sectionC_careful?.passages || []) {
    for (const q of p.questions || []) {
      map.set(Number(q.num), {
        num: Number(q.num),
        type: 'careful',
        stem: q.stem || '',
        options: q.options || {},
        answer: q.answer || '',
        analysis: q.analysis || '',
      });
    }
  }
  return map;
}

export function renderExamView(containerEl, ctx) {
  const { paper, params = {}, navigate, showToast, refreshHeader } = ctx;
  const modalRoot = document.getElementById('modal-root');

  if (!paper) {
    containerEl.innerHTML = `
      <div class="page-container narrow">
        <div class="card">
          <h2 class="card-title">未找到试卷数据</h2>
          <p class="text-secondary">请返回首页重新选择套卷。</p>
          <div class="card-footer">
            <button type="button" class="btn btn-primary" id="exam-go-home">返回首页</button>
          </div>
        </div>
      </div>
    `;
    containerEl.querySelector('#exam-go-home')?.addEventListener('click', () => navigate('dashboard'));
    return;
  }

  const isPractice = params.mode === 'practice';
  const practiceSection = isPractice ? params.section || 'listening' : null;
  const draftKey = isPractice ? `practice:${paper.id}:${practiceSection}` : `mock:${paper.id}`;
  const existingDraft = getDraft(draftKey);
  const qMetaMap = getAllQuestionMetaMap(paper);

  // Strict 3 stages configuration
  const strictStages = [
    {
      id: 'writing',
      label: '第一阶段：写作 (30分钟)',
      durationSec: (paper.part1_writing?.durationMin || 30) * 60,
      tabs: ['writing'],
    },
    {
      id: 'listening',
      label: '第二阶段：听力 (25分钟)',
      durationSec: (paper.part2_listening?.durationMin || 25) * 60,
      tabs: ['listening'],
    },
    {
      id: 'reading_translation',
      label: '第三阶段：阅读与翻译 (70分钟)',
      durationSec: 70 * 60,
      tabs: ['cloze', 'matching', 'careful', 'translation'],
    },
  ];

  // Runtime Exam Session State
  const session = {
    started: false,
    mode: isPractice ? 'practice' : params.mode === 'free' ? 'free' : 'strict',
    section: practiceSection,
    strictStageIdx: 0,
    activeTab: 'writing',
    carefulPassageIdx: 0,
    mobileSplitView: 'drawer', // 'drawer' | 'passage' | 'questions'
    splitLeftPct: 52,

    // Answers & Aids
    answers: {}, // { [qNum]: 'A'..'O' }
    writingText: '',
    translationText: '',
    eliminated: {}, // { [qNum]: ['A', 'C'] }
    flagged: new Set(),

    // Cloze interactive focus
    activeClozeNum: null,
    selectedBankLetter: null,

    // Practice reveal state
    revealedItems: new Set(), // question nums, groupIds, or 'cloze-all', 'writing-sample', 'translation-ref'
    showBilingual: false,

    // Timing
    stageRemainingSec: strictStages[0].durationSec,
    freeRemainingSec: 125 * 60,
    elapsedSec: 0,
    paused: false,
    warned5m: false,
    warned2m: false,
  };

  // Lifecycle handles for clean teardown
  let timerHandle = null;
  let saveTimerHandle = null;
  let audioPlayer = null;
  let activePopoverCleanups = [];
  let activeWindowListeners = [];

  function cleanupViewHooks() {
    for (const fn of activePopoverCleanups) {
      try {
        fn();
      } catch (_) {}
    }
    activePopoverCleanups = [];
    for (const [target, evt, fn] of activeWindowListeners) {
      target.removeEventListener(evt, fn);
    }
    activeWindowListeners = [];
    if (audioPlayer) {
      try {
        audioPlayer.destroy();
      } catch (_) {}
      audioPlayer = null;
    }
  }

  function fullCleanup() {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
    if (saveTimerHandle) {
      clearTimeout(saveTimerHandle);
      saveTimerHandle = null;
    }
    cleanupViewHooks();
    if (modalRoot) modalRoot.innerHTML = '';
  }

  /* ========================================================================
     Draft Persistence
     ======================================================================== */

  function hydrateFromDraft(draft) {
    if (!draft) return;
    if (!isPractice && (draft.mode === 'strict' || draft.mode === 'free')) {
      session.mode = draft.mode;
    }
    session.strictStageIdx = Number.isInteger(draft.strictStageIdx) ? draft.strictStageIdx : 0;
    session.activeTab = draft.activeTab || getAllowedTabs()[0];
    session.carefulPassageIdx = draft.carefulPassageIdx || 0;
    session.answers = { ...(draft.answers || {}) };
    session.writingText = draft.writingText || '';
    session.translationText = draft.translationText || '';
    session.eliminated = { ...(draft.eliminated || {}) };
    session.flagged = new Set(Array.isArray(draft.flagged) ? draft.flagged : []);
    if (typeof draft.stageRemainingSec === 'number') session.stageRemainingSec = draft.stageRemainingSec;
    if (typeof draft.freeRemainingSec === 'number') session.freeRemainingSec = draft.freeRemainingSec;
    if (typeof draft.elapsedSec === 'number') session.elapsedSec = draft.elapsedSec;
    if (!getAllowedTabs().includes(session.activeTab)) {
      session.activeTab = getAllowedTabs()[0];
    }
  }

  function persistDraftNow() {
    if (!session.started) return;
    saveDraft(draftKey, {
      paperId: paper.id,
      paperTitle: paper.title,
      mode: session.mode,
      section: session.section,
      strictStageIdx: session.strictStageIdx,
      activeTab: session.activeTab,
      carefulPassageIdx: session.carefulPassageIdx,
      answers: { ...session.answers },
      writingText: session.writingText,
      translationText: session.translationText,
      eliminated: { ...session.eliminated },
      flagged: [...session.flagged],
      stageRemainingSec: session.stageRemainingSec,
      freeRemainingSec: session.freeRemainingSec,
      elapsedSec: session.elapsedSec,
      updatedAt: new Date().toISOString(),
    });
  }

  function scheduleDraftSave(immediate = false) {
    if (saveTimerHandle) clearTimeout(saveTimerHandle);
    if (immediate) {
      persistDraftNow();
    } else {
      saveTimerHandle = setTimeout(persistDraftNow, 300);
    }
  }

  /* ========================================================================
     Tab & Question Scope Helpers
     ======================================================================== */

  function getAllowedTabs() {
    if (session.mode === 'practice') {
      if (session.section === 'writing_translation') return ['writing', 'translation'];
      return [session.section];
    }
    if (session.mode === 'strict') {
      return strictStages[session.strictStageIdx]?.tabs || ['writing'];
    }
    return ALL_TABS.map((t) => t.id);
  }

  function getScopeQuestionNums() {
    if (session.mode === 'practice') {
      if (session.section === 'listening') return rangeNums(1, 25);
      if (session.section === 'cloze') return rangeNums(26, 35);
      if (session.section === 'matching') return rangeNums(36, 45);
      if (session.section === 'careful') return rangeNums(46, 55);
      return [];
    }
    return rangeNums(1, 55);
  }

  function rangeNums(start, end) {
    const arr = [];
    for (let i = start; i <= end; i++) arr.push(i);
    return arr;
  }

  function getAnsweredCount() {
    const nums = getScopeQuestionNums();
    let count = 0;
    for (const n of nums) {
      if (session.answers[n]) count++;
    }
    return { answered: count, total: nums.length };
  }

  function isBookmarkedOrFlagged(num) {
    const qKey = `${paper.id}::${num}`;
    return session.flagged.has(num) || isBookmarked(qKey);
  }

  function handleToggleFlag(num) {
    const qKey = `${paper.id}::${num}`;
    const meta = qMetaMap.get(num) || { num, type: 'listening', stem: '', options: {}, answer: '', analysis: '' };
    const nowFlagged = !session.flagged.has(num);
    if (nowFlagged) {
      session.flagged.add(num);
    } else {
      session.flagged.delete(num);
    }
    // Sync with persistent bookmarks store
    const alreadyBookmarked = isBookmarked(qKey);
    if (nowFlagged !== alreadyBookmarked) {
      toggleBookmark(qKey, {
        paperId: paper.id,
        paperTitle: paper.title,
        num,
        type: meta.type,
        stem: meta.stem,
        options: meta.options,
        answer: meta.answer,
        userAnswer: session.answers[num] || '',
        analysis: meta.analysis,
      });
      refreshHeader();
    }
    scheduleDraftSave(true);
    return nowFlagged;
  }

  /* ========================================================================
     Timer Engine
     ======================================================================== */

  function updateTimerDisplay() {
    const pill = containerEl.querySelector('#exam-timer-pill');
    const clockEl = containerEl.querySelector('#exam-timer-clock');
    const stageBadge = containerEl.querySelector('#exam-stage-badge');
    if (!pill || !clockEl) return;

    if (session.mode === 'practice') {
      clockEl.textContent = formatClock(session.elapsedSec);
      pill.classList.remove('warn', 'urgent');
      return;
    }

    const rem = session.mode === 'strict' ? session.stageRemainingSec : session.freeRemainingSec;
    clockEl.textContent = formatClock(rem);
    pill.classList.toggle('warn', rem <= 300 && rem > 120);
    pill.classList.toggle('urgent', rem <= 120);

    if (stageBadge && session.mode === 'strict') {
      stageBadge.textContent = strictStages[session.strictStageIdx]?.label || '';
    }
  }

  function advanceStrictStage(auto = false) {
    if (session.strictStageIdx < strictStages.length - 1) {
      session.strictStageIdx += 1;
      const stage = strictStages[session.strictStageIdx];
      session.stageRemainingSec = stage.durationSec;
      session.warned5m = false;
      session.warned2m = false;
      session.activeTab = stage.tabs[0];
      scheduleDraftSave(true);
      showToast(
        auto ? `本阶段时间到，已自动进入「${stage.label}」` : `已进入「${stage.label}」`,
        'info',
        3400
      );
      renderWorkspace();
    } else {
      showToast('考试时间到，正在自动交卷评阅…', 'warning', 3000);
      submitExam();
    }
  }

  function startTimer() {
    if (timerHandle) clearInterval(timerHandle);
    timerHandle = setInterval(() => {
      if (!session.started || session.paused) return;
      session.elapsedSec += 1;

      if (session.mode === 'strict') {
        session.stageRemainingSec = Math.max(0, session.stageRemainingSec - 1);
        if (session.stageRemainingSec === 300 && !session.warned5m) {
          session.warned5m = true;
          showToast('当前阶段还剩 5 分钟，请注意把控节奏！', 'warning', 4000);
        } else if (session.stageRemainingSec === 120 && !session.warned2m) {
          session.warned2m = true;
          showToast('当前阶段仅剩 2 分钟！', 'error', 4000);
        } else if (session.stageRemainingSec <= 0) {
          advanceStrictStage(true);
          return;
        }
      } else if (session.mode === 'free') {
        session.freeRemainingSec = Math.max(0, session.freeRemainingSec - 1);
        if (session.freeRemainingSec === 300 && !session.warned5m) {
          session.warned5m = true;
          showToast('模考总时间还剩 5 分钟！', 'warning', 4000);
        } else if (session.freeRemainingSec <= 0) {
          showToast('125 分钟计时结束，你可以继续检查或点击交卷。', 'warning', 4000);
          session.paused = true;
        }
      }

      updateTimerDisplay();
      if (session.elapsedSec % 10 === 0) {
        persistDraftNow();
      }
    }, 1000);
  }

  /* ========================================================================
     Submission & Modals
     ======================================================================== */

  function submitExam() {
    fullCleanup();

    const fullAnswers = {
      ...session.answers,
      writing: session.writingText,
      translation: session.translationText,
    };
    const subjectiveScores = { writing: null, translation: null };
    const score = scoreAttempt(paper, fullAnswers, subjectiveScores);

    // In section practice mode, only keep wrong items belonging to the practiced section
    if (session.mode === 'practice') {
      const scopeSet = new Set(getScopeQuestionNums());
      if (Array.isArray(score.wrongItems)) {
        score.wrongItems = score.wrongItems.filter((item) => scopeSet.has(Number(item.num)));
      }
      score.totalObjective = scopeSet.size;
    }

    const attempt = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      paperId: paper.id,
      paperTitle: paper.title,
      mode: session.mode,
      section: session.section,
      timestamp: new Date().toISOString(),
      durationSec: session.elapsedSec,
      answers: fullAnswers,
      writingText: session.writingText,
      translationText: session.translationText,
      flagged: [...session.flagged],
      subjectiveScores,
      score,
    };

    recordAttempt(attempt);
    clearDraft(draftKey);
    refreshHeader();
    showToast('交卷成功！正在生成 710 分制复盘报告…', 'success', 2400);
    navigate('review', {
      paperId: paper.id,
      attemptId: attempt.id,
      paper,
      attempt,
    });
  }

  function openModal({ title, bodyHtml, footerHtml, size = '' }) {
    if (!modalRoot) return null;
    modalRoot.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="modal-dialog ${size}">
          <div class="modal-header">
            <h3 class="modal-title">${escapeHtml(title)}</h3>
            <button type="button" class="btn btn-ghost btn-sm" data-close-modal aria-label="关闭">✕</button>
          </div>
          <div class="modal-body">${bodyHtml}</div>
          ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
        </div>
      </div>
    `;
    const close = () => {
      if (modalRoot) modalRoot.innerHTML = '';
    };
    modalRoot.querySelector('.modal')?.addEventListener('click', (e) => {
      if (e.target.classList.contains('modal')) close();
    });
    modalRoot.querySelectorAll('[data-close-modal]').forEach((b) => b.addEventListener('click', close));
    return { root: modalRoot, close };
  }

  function openConfirmSubmitModal() {
    const { answered, total } = getAnsweredCount();
    const unanswered = total - answered;
    const flaggedCount = session.flagged.size;
    const wWords = countEnglishWords(session.writingText);
    const tWords = countEnglishWords(session.translationText);

    const modal = openModal({
      title: session.mode === 'practice' ? '确认提交本专项练习？' : '确认交卷并评阅？',
      bodyHtml: `
        <div class="stack-sm">
          ${
            total > 0
              ? `<p>客观题作答进度：<strong>${answered} / ${total}</strong>${
                  unanswered > 0 ? `（还有 <strong class="text-warning">${unanswered}</strong> 题未作答）` : '（全部已作答 ✓）'
                }</p>`
              : ''
          }
          ${
            session.mode !== 'practice' || session.section === 'writing_translation'
              ? `<p>作文已写 <strong>${wWords}</strong> 词 · 翻译已写 <strong>${tWords}</strong> 词</p>`
              : ''
          }
          ${flaggedCount > 0 ? `<p class="text-warning">★ 你标记了 ${flaggedCount} 道疑难/蒙题，交卷后可在复盘与收藏夹中重点查看。</p>` : ''}
          <p class="text-muted" style="font-size:0.88rem;">交卷后将自动换算 710 分制成绩、错题自动入库，并进入精听与主观题自评/AI批改页面。</p>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" data-close-modal>继续检查</button>
        <button type="button" class="btn btn-primary" id="modal-confirm-submit">确认交卷</button>
      `,
    });
    modal?.root.querySelector('#modal-confirm-submit')?.addEventListener('click', () => {
      modal.close();
      submitExam();
    });
  }

  function openConfirmNextStageModal() {
    const nextStage = strictStages[session.strictStageIdx + 1];
    if (!nextStage) {
      openConfirmSubmitModal();
      return;
    }
    const modal = openModal({
      title: '提前进入下一考试阶段？',
      bodyHtml: `
        <p>标准仿真模式下，进入 <strong>${escapeHtml(nextStage.label)}</strong> 后将无法返回上一阶段修改作答。</p>
        <p class="text-muted" style="font-size:0.88rem;">确认已完成当前阶段后继续。</p>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" data-close-modal>留在本阶段</button>
        <button type="button" class="btn btn-primary" id="modal-confirm-next-stage">确认进入下一阶段</button>
      `,
    });
    modal?.root.querySelector('#modal-confirm-next-stage')?.addEventListener('click', () => {
      modal.close();
      advanceStrictStage(false);
    });
  }

  function openAnswerSheetModal() {
    const allowed = new Set(getAllowedTabs());
    const sections = [];
    if (allowed.has('listening')) sections.push({ title: '听力理解 (Q1–25)', tab: 'listening', nums: rangeNums(1, 25) });
    if (allowed.has('cloze')) sections.push({ title: '选词填空 (Q26–35)', tab: 'cloze', nums: rangeNums(26, 35) });
    if (allowed.has('matching')) sections.push({ title: '长篇匹配 (Q36–45)', tab: 'matching', nums: rangeNums(36, 45) });
    if (allowed.has('careful')) sections.push({ title: '仔细阅读 (Q46–55)', tab: 'careful', nums: rangeNums(46, 55) });

    const bodyParts = [];
    if (allowed.has('writing') || allowed.has('translation')) {
      bodyParts.push(`
        <div class="row-wrap" style="margin-bottom: 12px;">
          ${
            allowed.has('writing')
              ? `<button type="button" class="btn btn-sm ${session.writingText.trim() ? 'btn-secondary' : ''}" data-sheet-tab="writing">
                  Part I 写作 (${countEnglishWords(session.writingText)} 词)
                </button>`
              : ''
          }
          ${
            allowed.has('translation')
              ? `<button type="button" class="btn btn-sm ${session.translationText.trim() ? 'btn-secondary' : ''}" data-sheet-tab="translation">
                  Part IV 翻译 (${countEnglishWords(session.translationText)} 词)
                </button>`
              : ''
          }
        </div>
      `);
    }

    for (const sec of sections) {
      bodyParts.push(`
        <div style="margin-bottom: 14px;">
          <div style="font-weight: 700; font-size: 0.9rem; margin-bottom: 8px;">${sec.title}</div>
          <div class="sheet-grid">
            ${sec.nums
              .map((n) => {
                const ans = session.answers[n];
                const flagged = isBookmarkedOrFlagged(n);
                return `<button type="button" class="sheet-cell ${ans ? 'answered' : ''} ${flagged ? 'flagged' : ''}"
                  data-sheet-tab="${sec.tab}" data-sheet-q="${n}" title="第 ${n} 题${ans ? `：已选 ${ans}` : '：未作答'}">
                  ${n}${ans ? `<span style="font-size:0.7rem;margin-left:2px;opacity:0.85;">${ans}</span>` : ''}
                </button>`;
              })
              .join('')}
          </div>
        </div>
      `);
    }

    const modal = openModal({
      title: '答题卡总览',
      size: 'modal-lg',
      bodyHtml: `
        <div class="row-wrap" style="margin-bottom: 14px; font-size: 0.82rem;">
          <span class="badge badge-primary">蓝底 = 已作答</span>
          <span class="badge">灰底 = 未作答</span>
          <span class="badge badge-warning">橙点 = 已标星疑难</span>
        </div>
        ${bodyParts.join('') || '<p class="text-muted">当前阶段为主观题作答。</p>'}
      `,
      footerHtml: `<button type="button" class="btn btn-primary" data-close-modal>关闭答题卡</button>`,
    });

    modal?.root.querySelectorAll('[data-sheet-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-sheet-tab');
        const qNum = Number(btn.getAttribute('data-sheet-q') || 0);
        modal.close();
        if (tab === 'careful' && qNum >= 51) {
          session.carefulPassageIdx = 1;
        } else if (tab === 'careful' && qNum >= 46 && qNum <= 50) {
          session.carefulPassageIdx = 0;
        }
        if (tab && tab !== session.activeTab) {
          session.activeTab = tab;
          scheduleDraftSave(true);
          renderWorkspace();
        } else if (tab === 'careful') {
          renderActiveSection();
        }
        if (qNum) {
          setTimeout(() => {
            const el = containerEl.querySelector(`[data-q-anchor="${qNum}"]`);
            el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 40);
        }
      });
    });
  }

  /* ========================================================================
     Pre-Start Briefing Screen (Mock Exam Mode Selector)
     ======================================================================== */

  function renderPreStartScreen() {
    let chosenMode = session.mode;
    const hasDraft = Boolean(existingDraft && existingDraft.paperId === paper.id);

    containerEl.innerHTML = `
      <div class="page-container narrow stack-lg">
        <div class="row-between">
          <button type="button" class="btn btn-ghost btn-sm" id="pre-back-dash">← 返回首页看板</button>
          <span class="badge badge-primary">全真模拟考前确认</span>
        </div>

        <div class="card stack">
          <div>
            <span class="tag">${paper.year}年${paper.month}月 · 第 ${paper.set} 套</span>
            <h1 class="page-title" style="margin-top: 8px;">${escapeHtml(paper.title)}</h1>
            <p class="page-subtitle">全卷共 55 道客观题 + 写作 + 翻译 · 总分 710 分 · 官方总时长 125 分钟</p>
          </div>

          ${
            hasDraft
              ? `
            <div class="card card-compact" style="background: var(--accent-soft); border-color: var(--accent-border);">
              <div class="row-between">
                <div>
                  <strong>检测到未完成的作答草稿</strong>
                  <div class="text-secondary" style="font-size: 0.85rem;">
                    已自动保存你的答案、排除划线、标星和剩余时间。
                  </div>
                </div>
                <div class="row-wrap">
                  <button type="button" class="btn btn-primary btn-sm" id="btn-pre-resume">继续上次作答</button>
                  <button type="button" class="btn btn-ghost btn-sm" id="btn-pre-reset">清空重做</button>
                </div>
              </div>
            </div>
          `
              : ''
          }

          <div class="stack-sm">
            <div class="form-label">选择模拟考模式：</div>
            <div class="grid-2">
              <button type="button" class="mode-option ${chosenMode === 'strict' ? 'selected' : ''}" data-pick-mode="strict">
                <div class="row-between">
                  <strong>🎯 标准仿真模考</strong>
                  <span class="badge badge-primary">推荐 / 默认</span>
                </div>
                <ul style="margin: 4px 0 0; padding-left: 18px; font-size: 0.86rem; color: var(--text-secondary); line-height: 1.65;">
                  <li>严格三阶段计时：30m 写作 → 25m 听力 → 70m 阅读与翻译</li>
                  <li>听力音频开播后锁定进度条，不可暂停或回放</li>
                  <li>防剧透词典：仅支持荧光笔高亮与「先收生词，交卷看释义」</li>
                </ul>
              </button>

              <button type="button" class="mode-option ${chosenMode === 'free' ? 'selected' : ''}" data-pick-mode="free">
                <div class="row-between">
                  <strong>🌿 宽松模拟模式</strong>
                  <span class="badge">自由节奏</span>
                </div>
                <ul style="margin: 4px 0 0; padding-left: 18px; font-size: 0.86rem; color: var(--text-secondary); line-height: 1.65;">
                  <li>125 分钟总计时，可随时暂停与自由切换任意题型</li>
                  <li>听力音频支持拖动进度、暂停、倍速与 ±5 秒微调</li>
                  <li>开放词典：阅读中点词/划词立即查看音标与中文释义</li>
                </ul>
              </button>
            </div>
          </div>

          <div class="card-footer">
            <button type="button" class="btn btn-ghost" id="pre-cancel">取消</button>
            <button type="button" class="btn btn-primary btn-lg" id="btn-begin-exam">开始考试 →</button>
          </div>
        </div>
      </div>
    `;

    containerEl.querySelector('#pre-back-dash')?.addEventListener('click', () => navigate('dashboard'));
    containerEl.querySelector('#pre-cancel')?.addEventListener('click', () => navigate('dashboard'));

    containerEl.querySelectorAll('[data-pick-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        chosenMode = btn.getAttribute('data-pick-mode') || 'strict';
        containerEl.querySelectorAll('[data-pick-mode]').forEach((b) => {
          b.classList.toggle('selected', b === btn);
        });
      });
    });

    containerEl.querySelector('#btn-pre-resume')?.addEventListener('click', () => {
      hydrateFromDraft(existingDraft);
      beginSession();
    });

    containerEl.querySelector('#btn-pre-reset')?.addEventListener('click', () => {
      clearDraft(draftKey);
      showToast('已清除旧草稿', 'info');
      renderPreStartScreen();
    });

    containerEl.querySelector('#btn-begin-exam')?.addEventListener('click', () => {
      session.mode = chosenMode;
      session.strictStageIdx = 0;
      session.stageRemainingSec = strictStages[0].durationSec;
      session.freeRemainingSec = 125 * 60;
      session.activeTab = chosenMode === 'strict' ? 'writing' : 'writing';
      beginSession();
    });
  }

  function beginSession() {
    session.started = true;
    scheduleDraftSave(true);
    renderWorkspace();
    startTimer();
  }

  /* ========================================================================
     Workspace Shell & Toolbar
     ======================================================================== */

  function updateToolbarProgress() {
    const btn = containerEl.querySelector('#btn-answer-sheet');
    if (!btn) return;
    const { answered, total } = getAnsweredCount();
    btn.textContent = total > 0 ? `答题卡 ${answered}/${total}` : '答题卡';
  }

  function renderWorkspace() {
    cleanupViewHooks();
    const allowedTabs = getAllowedTabs();
    if (!allowedTabs.includes(session.activeTab)) {
      session.activeTab = allowedTabs[0];
    }

    const modeBadge =
      session.mode === 'practice'
        ? `<span class="badge badge-success">${escapeHtml(SECTION_LABELS[session.section] || '专项刷题')}</span>`
        : session.mode === 'strict'
        ? `<span class="badge badge-warning" id="exam-stage-badge">${escapeHtml(strictStages[session.strictStageIdx]?.label || '标准仿真')}</span>`
        : `<span class="badge badge-primary">宽松模考</span>`;

    const { answered, total } = getAnsweredCount();

    containerEl.innerHTML = `
      <div class="exam-toolbar">
        <div class="exam-toolbar-inner">
          <div class="exam-toolbar-left">
            <button type="button" class="btn btn-ghost btn-sm" id="btn-exit-exam" title="保存进度并返回首页">← 退出</button>
            <span class="exam-paper-name" title="${escapeHtml(paper.title)}">${escapeHtml(paper.title)}</span>
            ${modeBadge}
          </div>

          <div class="exam-section-strip" role="tablist" aria-label="试卷板块切换">
            ${allowedTabs
              .map((tabId) => {
                const meta = ALL_TABS.find((t) => t.id === tabId) || { id: tabId, label: tabId, short: tabId };
                return `<button type="button" role="tab" aria-selected="${session.activeTab === tabId}"
                  class="btn btn-sm ${session.activeTab === tabId ? 'btn-primary' : 'btn-ghost'}"
                  data-exam-tab="${tabId}">
                  ${meta.label}
                </button>`;
              })
              .join('')}
          </div>

          <div class="exam-toolbar-right">
            <div class="timer-pill" id="exam-timer-pill" title="${session.mode === 'practice' ? '已用时间' : '剩余时间'}">
              <span>${session.mode === 'practice' ? '⏱' : '⏳'}</span>
              <span id="exam-timer-clock">${formatClock(
                session.mode === 'practice'
                  ? session.elapsedSec
                  : session.mode === 'strict'
                  ? session.stageRemainingSec
                  : session.freeRemainingSec
              )}</span>
              ${
                session.mode !== 'strict'
                  ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-pause" style="min-height:28px;padding:0 6px;">${
                      session.paused ? '继续' : '暂停'
                    }</button>`
                  : ''
              }
            </div>

            <button type="button" class="btn btn-sm" id="btn-answer-sheet">
              ${total > 0 ? `答题卡 ${answered}/${total}` : '答题卡'}
            </button>

            ${
              session.mode === 'strict' && session.strictStageIdx < strictStages.length - 1
                ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-next-stage">进入下一阶段 →</button>`
                : ''
            }

            <button type="button" class="btn btn-primary btn-sm" id="btn-submit-exam">
              ${session.mode === 'practice' ? '交卷复盘' : '交卷评阅'}
            </button>
          </div>
        </div>
      </div>

      <div id="exam-body" class="page-container exam-fluid"></div>
    `;

    // Bind toolbar controls
    containerEl.querySelector('#btn-exit-exam')?.addEventListener('click', () => {
      persistDraftNow();
      showToast('已自动保存当前作答草稿，下次可无缝继续', 'info', 2200);
      navigate('dashboard');
    });

    containerEl.querySelectorAll('[data-exam-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.getAttribute('data-exam-tab');
        if (nextTab && nextTab !== session.activeTab) {
          session.activeTab = nextTab;
          scheduleDraftSave(true);
          renderWorkspace();
        }
      });
    });

    containerEl.querySelector('#btn-toggle-pause')?.addEventListener('click', (e) => {
      session.paused = !session.paused;
      e.currentTarget.textContent = session.paused ? '继续' : '暂停';
      showToast(session.paused ? '计时已暂停' : '计时已恢复', 'info', 1400);
    });

    containerEl.querySelector('#btn-answer-sheet')?.addEventListener('click', openAnswerSheetModal);
    containerEl.querySelector('#btn-next-stage')?.addEventListener('click', openConfirmNextStageModal);
    containerEl.querySelector('#btn-submit-exam')?.addEventListener('click', openConfirmSubmitModal);

    updateTimerDisplay();
    renderActiveSection();
  }

  /* ========================================================================
     Active Section Renderers
     ======================================================================== */

  function dictMode() {
    return session.mode === 'strict' ? 'strict' : 'open';
  }

  function hookPopover(el) {
    if (!el) return;
    try {
      const cleanup = attachWordPopover(el, {
        mode: dictMode(),
        paperId: paper.id,
        paperTitle: paper.title,
      });
      if (typeof cleanup === 'function') {
        activePopoverCleanups.push(cleanup);
      }
    } catch (err) {
      console.warn('attachWordPopover error:', err);
    }
  }

  function mountFriendlyAnalysis(slotEl, q, questionType, { evidenceText = '', wordBankItem = null } = {}) {
    if (!slotEl || !q) return;
    const questionData = {
      num: Number(q.num),
      type: questionType,
      stem: q.stem || q.prompt || q.statement || '',
      options: q.options || null,
      answer: q.answer || '',
      userAnswer: session.answers[Number(q.num)] || '',
      analysis: q.analysis || '',
      analysisStructured: q.analysisStructured || null,
      evidenceText: evidenceText || q.evidenceQuote || '',
      wordInfo: wordBankItem || null,
    };
    const opts = {
      paperId: paper.id,
      paperTitle: paper.title,
      qKey: `${paper.id}::${q.num}`,
      showToast,
      refreshHeader,
      navigate,
      compact: true,
    };
    try {
      renderFriendlyAnalysis(slotEl, questionData, opts);
    } catch (err) {
      console.warn('renderFriendlyAnalysis fallback:', err);
      slotEl.innerHTML = `<div class="analysis-box"><strong>正确答案：${escapeHtml(q.answer || '')}</strong><div style="margin-top:4px;">${escapeHtml(q.analysis || '暂无解析')}</div></div>`;
    }
  }

  function bindBilingualToggles(root) {
    if (!root) return;
    const sync = () => {
      root.querySelectorAll('.bilingual-zh').forEach((el) => {
        el.hidden = !session.showBilingual;
      });
      root.querySelectorAll('[data-toggle-bilingual]').forEach((btn) => {
        btn.classList.toggle('active', session.showBilingual);
        btn.setAttribute('aria-pressed', String(session.showBilingual));
        btn.textContent = session.showBilingual ? '🌐 隐藏中文译文' : '🌐 显示中文译文';
      });
    };
    root.querySelectorAll('[data-toggle-bilingual]').forEach((btn) => {
      btn.addEventListener('click', () => {
        session.showBilingual = !session.showBilingual;
        sync();
      });
    });
    sync();
  }

  function renderActiveSection() {
    cleanupViewHooks();
    const host = containerEl.querySelector('#exam-body');
    if (!host) return;

    switch (session.activeTab) {
      case 'writing':
        renderWritingSection(host);
        break;
      case 'listening':
        renderListeningSection(host);
        break;
      case 'cloze':
        renderClozeSection(host);
        break;
      case 'matching':
        renderMatchingSection(host);
        break;
      case 'careful':
        renderCarefulSection(host);
        break;
      case 'translation':
        renderTranslationSection(host);
        break;
      default:
        renderWritingSection(host);
    }
  }

  /* ---------- 1. Writing Section ---------- */
  function renderWritingSection(host) {
    const w = paper.part1_writing || {};
    const [minW, maxW] = Array.isArray(w.wordRange) && w.wordRange.length === 2 ? w.wordRange : [120, 180];
    const showSample = session.revealedItems.has('writing-sample');

    host.innerHTML = `
      <div class="page-container narrow stack" style="padding: 4px 0 32px;">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Part I · Writing</h2>
            <span class="badge badge-primary">建议词数 ${minW}–${maxW} 词 · 占分 15% (106.5 分)</span>
          </div>
          <div id="writing-directions" class="passage-directions">
            ${escapeHtml(w.directions || 'Write an essay according to the prompt.')}
          </div>

          <label for="writing-textarea" class="form-label" style="display:block; margin-bottom: 8px;">
            作答区（支持自动保存，点击或划选上方题目英文单词可${dictMode() === 'strict' ? '高亮或先收藏生词' : '即时查词'}）：
          </label>
          <textarea id="writing-textarea" class="textarea essay-editor"
            placeholder="Start typing your CET-4 essay here..." spellcheck="false">${escapeHtml(session.writingText)}</textarea>

          <div class="word-counter-bar" id="writing-word-bar"></div>
        </div>

        ${
          session.mode === 'practice'
            ? `
          <div class="card">
            <div class="row-between">
              <div>
                <strong>专项练习参考解析</strong>
                <div class="text-muted" style="font-size:0.84rem;">随时对照参考范文、评分要点与高分表达</div>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-toggle-writing-sample">
                ${showSample ? '收起解析' : '查看范文与解析'}
              </button>
            </div>
            <div id="writing-sample-panel" style="margin-top: 14px; ${showSample ? '' : 'display:none;'}">
              ${
                w.sampleEssay
                  ? `<div class="analysis-box">
                      <div style="font-weight:700; margin-bottom:6px;">参考范文</div>
                      <div class="passage-body" style="white-space: pre-line;">${escapeHtml(w.sampleEssay)}</div>
                      ${
                        w.sampleTranslation
                          ? `<div style="margin-top:10px; padding-top:10px; border-top:1px solid var(--border-subtle); color:var(--text-secondary);">
                              <strong>参考译文：</strong><br/>${escapeHtml(w.sampleTranslation)}
                            </div>`
                          : ''
                      }
                    </div>`
                  : '<p class="text-muted">本套试卷暂无范文数据。</p>'
              }
              ${
                Array.isArray(w.scoringPoints) && w.scoringPoints.length > 0
                  ? `<div style="margin-top: 12px;">
                      <strong>评分要点：</strong>
                      <ul style="margin:6px 0 0; padding-left: 20px;">${w.scoringPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('')}</ul>
                    </div>`
                  : ''
              }
              ${
                Array.isArray(w.usefulExpressions) && w.usefulExpressions.length > 0
                  ? `<div class="row-wrap" style="margin-top: 12px;">
                      <strong>亮点表达：</strong>
                      ${w.usefulExpressions.map((exp) => `<span class="tag">${escapeHtml(exp)}</span>`).join('')}
                    </div>`
                  : ''
              }
            </div>
          </div>
        `
            : ''
        }
      </div>
    `;

    hookPopover(host.querySelector('#writing-directions'));
    if (showSample) hookPopover(host.querySelector('#writing-sample-panel'));

    const ta = host.querySelector('#writing-textarea');
    const bar = host.querySelector('#writing-word-bar');

    function updateCounter() {
      const count = countEnglishWords(ta.value);
      let badgeHtml = '';
      if (count === 0) {
        badgeHtml = `<span class="badge">目标 ${minW}–${maxW} 词</span>`;
      } else if (count < minW) {
        badgeHtml = `<span class="badge">距 ${minW} 词还差 ${minW - count} 词</span>`;
      } else if (count <= maxW) {
        badgeHtml = `<span class="badge badge-success">✓ 已达建议范围 (${minW}–${maxW} 词)</span>`;
      } else {
        badgeHtml = `<span class="badge badge-warning">略超 ${maxW} 词 (+${count - maxW})，注意精炼</span>`;
      }
      bar.innerHTML = `
        <span>当前词数：<strong class="font-mono" style="font-size:1.05rem;">${count}</strong> words</span>
        ${badgeHtml}
      `;
    }

    updateCounter();
    ta?.addEventListener('input', () => {
      session.writingText = ta.value;
      updateCounter();
      scheduleDraftSave(false);
    });

    host.querySelector('#btn-toggle-writing-sample')?.addEventListener('click', (e) => {
      const panel = host.querySelector('#writing-sample-panel');
      if (session.revealedItems.has('writing-sample')) {
        session.revealedItems.delete('writing-sample');
        panel.style.display = 'none';
        e.currentTarget.textContent = '查看范文与解析';
      } else {
        session.revealedItems.add('writing-sample');
        panel.style.display = 'block';
        e.currentTarget.textContent = '收起解析';
        hookPopover(panel);
      }
    });
  }

  /* ---------- 2. Listening Section (Q1–25) ---------- */
  function renderListeningSection(host) {
    const listening = paper.part2_listening || {};
    const sections = listening.sections || [];
    const audioRanges = [];
    for (const sec of sections) {
      for (const grp of sec.groups || []) {
        if (Array.isArray(grp.audioRange) && grp.audioRange.length === 2 && grp.audioRange[0] != null) {
          audioRanges.push({
            id: grp.groupId,
            label: grp.label || grp.groupId,
            start: grp.audioRange[0],
            end: grp.audioRange[1],
          });
        }
      }
    }

    host.innerHTML = `
      <div class="page-container narrow stack" style="padding: 4px 0 36px;">
        <div style="position: sticky; top: calc(var(--header-h) + var(--exam-toolbar-h) + 6px); z-index: 16;">
          ${
            session.mode === 'strict'
              ? `<div class="badge badge-warning" style="margin-bottom: 6px; width: 100%; justify-content: center; padding: 6px 12px;">
                  🔒 标准仿真听力模式：点击播放开始考试，音频开播后将锁定进度条且不可暂停或重播
                </div>`
              : ''
          }
          <div id="listening-audio-host"></div>
        </div>

        <div class="stack" id="listening-questions-wrap">
          ${sections
            .map(
              (sec) => `
            <div class="card stack-sm">
              <div class="card-header" style="margin-bottom: 4px;">
                <h2 class="card-title">Section ${escapeHtml(sec.section)} · ${escapeHtml(sec.title || '')}</h2>
                <span class="tag">${sec.section === 'C' ? '每题 14.2 分' : '每题 7.1 分'}</span>
              </div>
              ${sec.directions ? `<div class="passage-directions" style="margin-bottom:8px;">${escapeHtml(sec.directions)}</div>` : ''}
              ${(sec.groups || [])
                .map((grp) => renderListeningGroupHtml(grp))
                .join('')}
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `;

    // Mount audio player once for this tab
    const audioHost = host.querySelector('#listening-audio-host');
    if (audioHost) {
      const audioSrc = paper.audioPath ? `./${paper.audioPath.replace(/^\.?\//, '')}` : '';
      try {
        audioPlayer = createAudioPlayer(audioHost, {
          src: audioSrc,
          mode: session.mode === 'strict' ? 'strict' : 'free',
          audioRanges,
          onEnded: () => {
            showToast('听力音频已播放完毕，请核对填涂答案。', 'info', 3500);
          },
          onTimeUpdate: () => {},
        });
      } catch (err) {
        console.error('createAudioPlayer error:', err);
        audioHost.innerHTML = `<div class="audio-bar"><span class="text-danger">音频播放器初始化失败：${escapeHtml(err.message)}</span></div>`;
      }
    }

    bindMcqInteractions(host.querySelector('#listening-questions-wrap'));

    // Practice-mode per-group transcript & friendly analysis toggle
    if (session.mode === 'practice') {
      const groupById = new Map();
      for (const sec of sections) {
        for (const grp of sec.groups || []) {
          groupById.set(grp.groupId || grp.label || 'grp', grp);
        }
      }

      const mountGroupFriendly = (gid, box) => {
        const grp = groupById.get(gid);
        if (!grp || !box) return;
        const transcript = Array.isArray(grp.transcript) ? grp.transcript : [];
        for (const q of grp.questions || []) {
          const slot = box.querySelector(`[data-fa-listening-q="${q.num}"]`);
          if (!slot) continue;
          const evLines = transcript
            .filter((line) => Array.isArray(line.evidenceFor) && line.evidenceFor.includes(Number(q.num)))
            .map((line) => line.en)
            .filter(Boolean);
          const evidenceText = evLines.join(' ') || transcript.map((l) => l.en).filter(Boolean).slice(0, 3).join(' ');
          mountFriendlyAnalysis(slot, q, 'listening', { evidenceText });
        }
      };

      // Mount any already-revealed groups
      for (const [gid] of groupById.entries()) {
        if (session.revealedItems.has(gid)) {
          const box = host.querySelector(`[data-group-analysis-box="${CSS.escape(gid)}"]`);
          mountGroupFriendly(gid, box);
          if (box) hookPopover(box);
        }
      }

      bindBilingualToggles(host);

      host.querySelectorAll('[data-toggle-group-analysis]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const gid = btn.getAttribute('data-toggle-group-analysis');
          const box = host.querySelector(`[data-group-analysis-box="${CSS.escape(gid)}"]`);
          if (!box) return;
          if (session.revealedItems.has(gid)) {
            session.revealedItems.delete(gid);
            box.style.display = 'none';
            btn.textContent = '查看本组原文与解析';
          } else {
            session.revealedItems.add(gid);
            box.style.display = 'block';
            btn.textContent = '收起解析';
            mountGroupFriendly(gid, box);
            hookPopover(box);
          }
          // Highlight correct/wrong options for questions in this group
          const qNums = (btn.getAttribute('data-group-qnums') || '')
            .split(',')
            .map(Number)
            .filter(Boolean);
          for (const n of qNums) {
            refreshQuestionCardFeedback(host, n, session.revealedItems.has(gid));
          }
        });
      });

      host.querySelectorAll('[data-jump-audio-sec]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sec = Number(btn.getAttribute('data-jump-audio-sec'));
          if (audioPlayer && Number.isFinite(sec)) {
            audioPlayer.seekTo(sec);
            audioPlayer.play();
          }
        });
      });
    }
  }

  function renderListeningGroupHtml(grp) {
    const gid = grp.groupId || grp.label || 'grp';
    const isRevealed = session.mode === 'practice' && session.revealedItems.has(gid);
    const qNums = (grp.questions || []).map((q) => q.num);
    const hasRange = Array.isArray(grp.audioRange) && grp.audioRange[0] != null;
    const hasZh = Array.isArray(grp.transcript) && grp.transcript.some((line) => Boolean(line.zh));

    return `
      <div style="padding-top: 8px; border-top: 1px dashed var(--border-subtle);">
        <div class="row-between" style="margin-bottom: 10px;">
          <strong style="font-size: 0.94rem; color: var(--accent);">${escapeHtml(grp.label || gid)}</strong>
          <div class="row-wrap">
            ${
              session.mode === 'practice' && hasRange
                ? `<button type="button" class="btn btn-ghost btn-sm" data-jump-audio-sec="${grp.audioRange[0]}">▶ 从本组开播</button>`
                : ''
            }
            ${
              session.mode === 'practice'
                ? `<button type="button" class="btn btn-secondary btn-sm" data-toggle-group-analysis="${escapeHtml(gid)}" data-group-qnums="${qNums.join(',')}">
                    ${isRevealed ? '收起解析' : '查看本组原文与解析'}
                  </button>`
                : ''
            }
          </div>
        </div>

        ${(grp.questions || [])
          .map((q) => renderMcqCardHtml(q, { showPracticeReveal: false, revealed: isRevealed }))
          .join('')}

        ${
          session.mode === 'practice'
            ? `
          <div class="analysis-box" data-group-analysis-box="${escapeHtml(gid)}" style="margin-bottom: 14px; ${isRevealed ? '' : 'display:none;'}">
            <div class="row-between" style="margin-bottom: 8px;">
              <strong>本组听力原文与保姆级解析</strong>
              ${
                hasZh
                  ? `<button type="button" class="bilingual-toggle ${session.showBilingual ? 'active' : ''}" data-toggle-bilingual aria-pressed="${session.showBilingual}">
                      ${session.showBilingual ? '🌐 隐藏中文译文' : '🌐 显示中文译文'}
                    </button>`
                  : ''
              }
            </div>
            ${
              Array.isArray(grp.transcript) && grp.transcript.length > 0
                ? `<div style="margin-bottom: 12px;">
                    ${grp.transcript
                      .map((line) => {
                        const hasEv = Array.isArray(line.evidenceFor) && line.evidenceFor.length > 0;
                        return `
                          <div class="transcript-line ${hasEv ? 'has-evidence' : ''}">
                            <div class="passage-body" style="font-size: 0.94rem; line-height: 1.6;">
                              ${line.speaker ? `<span class="transcript-speaker">${escapeHtml(line.speaker)}:</span>` : ''}
                              ${escapeHtml(line.en || '')}
                              ${hasEv ? `<span class="badge badge-success" style="margin-left:6px;">Q${line.evidenceFor.join(',')} 依据</span>` : ''}
                            </div>
                            ${line.zh ? `<div class="bilingual-zh" ${session.showBilingual ? '' : 'hidden'}>${escapeHtml(line.zh)}</div>` : ''}
                          </div>
                        `;
                      })
                      .join('')}
                  </div>`
                : ''
            }
            <div class="stack-sm">
              ${(grp.questions || [])
                .map(
                  (q) => `
                <div>
                  <div class="row-wrap" style="gap: 6px; margin-bottom: 4px;">
                    <strong>Q${q.num} 答案：${escapeHtml(q.answer)}</strong>
                    ${q.prompt ? `<span class="text-secondary" style="font-size:0.88rem;">${escapeHtml(q.prompt)}</span>` : ''}
                  </div>
                  <div data-fa-listening-q="${q.num}"></div>
                </div>
              `
                )
                .join('')}
            </div>
          </div>
        `
            : ''
        }
      </div>
    `;
  }

  /* ---------- Shared MCQ Card Builder & Event Binder ---------- */
  function renderMcqCardHtml(q, { showPracticeReveal = true, revealed = false } = {}) {
    const num = Number(q.num);
    const selected = session.answers[num] || '';
    const elimList = session.eliminated[num] || [];
    const flagged = isBookmarkedOrFlagged(num);
    const stemText = q.stem || q.prompt || '';
    const options = q.options || {};
    const letters = Object.keys(options);

    return `
      <div class="q-card ${flagged ? 'q-flagged' : ''}" data-q-anchor="${num}" data-q-card="${num}">
        <div class="q-card-header">
          <span class="q-num ${selected ? 'answered' : ''}" data-q-num-badge="${num}">${num}</span>
          <div class="q-stem">${stemText ? escapeHtml(stemText) : `<span class="text-muted" style="font-family:var(--font-sans);font-weight:500;">听音频并选择最佳选项</span>`}</div>
          <div class="q-actions">
            ${
              session.mode === 'practice' && showPracticeReveal
                ? `<button type="button" class="btn btn-ghost btn-sm" data-toggle-q-analysis="${num}">
                    ${revealed ? '收起解析' : '查看解析'}
                  </button>`
                : ''
            }
            <button type="button" class="q-flag-btn ${flagged ? 'active' : ''}" data-flag-q="${num}"
              title="标星疑难/蒙题" aria-label="标星第 ${num} 题" aria-pressed="${flagged}">
              ${flagged ? '★' : '☆'}
            </button>
          </div>
        </div>

        <div class="option-list">
          ${letters
            .map((L) => {
              const isSel = selected === L;
              const isElim = elimList.includes(L);
              let stateCls = '';
              if (revealed) {
                if (L === q.answer) stateCls = 'correct';
                else if (isSel && L !== q.answer) stateCls = 'wrong';
              } else if (isSel) {
                stateCls = 'selected';
              }
              return `
                <div class="option-row ${stateCls} ${isElim ? 'eliminated' : ''}" data-opt-row="${num}:${L}">
                  <button type="button" class="option-main-btn" data-select-opt="${num}:${L}">
                    <span class="option-letter">${escapeHtml(L)}</span>
                    <span class="option-text">${escapeHtml(options[L])}</span>
                  </button>
                  <button type="button" class="option-strike-btn" data-strike-opt="${num}:${L}"
                    title="排除/划掉此选项（也可右键点击选项）" aria-label="划掉选项 ${L}">
                    ${isElim ? '↩' : '⊘'}
                  </button>
                </div>
              `;
            })
            .join('')}
        </div>

        ${
          session.mode === 'practice' && showPracticeReveal
            ? `
          <div data-q-analysis-box="${num}" style="${revealed ? '' : 'display:none;'}">
            <div data-fa-mcq-q="${num}"></div>
          </div>
        `
            : ''
        }
      </div>
    `;
  }

  function refreshQuestionCardFeedback(root, num, revealed) {
    const meta = qMetaMap.get(num);
    if (!meta) return;
    const card = root.querySelector(`[data-q-card="${num}"]`);
    if (!card) return;
    const sel = session.answers[num] || '';
    card.querySelectorAll('.option-row').forEach((row) => {
      const [, letter] = (row.getAttribute('data-opt-row') || '').split(':');
      row.classList.remove('selected', 'correct', 'wrong');
      if (revealed) {
        if (letter === meta.answer) row.classList.add('correct');
        else if (sel === letter && letter !== meta.answer) row.classList.add('wrong');
      } else if (sel === letter) {
        row.classList.add('selected');
      }
    });
  }

  function bindMcqInteractions(root, { onEvidencePara, onRevealQuestion } = {}) {
    if (!root) return;

    // Select option
    root.querySelectorAll('[data-select-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [numStr, letter] = btn.getAttribute('data-select-opt').split(':');
        const num = Number(numStr);
        session.answers[num] = letter;

        // If option was eliminated, un-eliminate on select
        if (Array.isArray(session.eliminated[num])) {
          session.eliminated[num] = session.eliminated[num].filter((l) => l !== letter);
        }

        const card = root.querySelector(`[data-q-card="${num}"]`);
        const isRevealed = session.mode === 'practice' && session.revealedItems.has(`q-${num}`);
        card?.querySelector(`[data-q-num-badge="${num}"]`)?.classList.add('answered');
        card?.querySelectorAll('.option-row').forEach((row) => {
          const [, l] = (row.getAttribute('data-opt-row') || '').split(':');
          row.classList.toggle('eliminated', (session.eliminated[num] || []).includes(l));
        });
        refreshQuestionCardFeedback(root, num, isRevealed);
        if (isRevealed && typeof onRevealQuestion === 'function') {
          onRevealQuestion(num, root.querySelector(`[data-fa-mcq-q="${num}"]`));
        }
        updateToolbarProgress();
        scheduleDraftSave(true);
      });
    });

    // Strikethrough elimination (button click + right click on option row)
    function toggleElim(num, letter) {
      const list = new Set(session.eliminated[num] || []);
      if (list.has(letter)) list.delete(letter);
      else list.add(letter);
      session.eliminated[num] = [...list];
      const row = root.querySelector(`[data-opt-row="${num}:${letter}"]`);
      const sBtn = root.querySelector(`[data-strike-opt="${num}:${letter}"]`);
      const nowElim = list.has(letter);
      row?.classList.toggle('eliminated', nowElim);
      if (sBtn) sBtn.textContent = nowElim ? '↩' : '⊘';
      scheduleDraftSave(true);
    }

    root.querySelectorAll('[data-strike-opt]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const [numStr, letter] = btn.getAttribute('data-strike-opt').split(':');
        toggleElim(Number(numStr), letter);
      });
    });

    root.querySelectorAll('[data-opt-row]').forEach((row) => {
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const [numStr, letter] = row.getAttribute('data-opt-row').split(':');
        toggleElim(Number(numStr), letter);
      });
    });

    // Flag/star uncertain question
    root.querySelectorAll('[data-flag-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number(btn.getAttribute('data-flag-q'));
        const nowFlagged = handleToggleFlag(num);
        btn.classList.toggle('active', nowFlagged);
        btn.setAttribute('aria-pressed', String(nowFlagged));
        btn.textContent = nowFlagged ? '★' : '☆';
        root.querySelector(`[data-q-card="${num}"]`)?.classList.toggle('q-flagged', nowFlagged);
      });
    });

    // Practice-mode per-question analysis toggle
    root.querySelectorAll('[data-toggle-q-analysis]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number(btn.getAttribute('data-toggle-q-analysis'));
        const key = `q-${num}`;
        const box = root.querySelector(`[data-q-analysis-box="${num}"]`);
        const nowShow = !session.revealedItems.has(key);
        if (nowShow) {
          session.revealedItems.add(key);
          if (box) box.style.display = 'block';
          btn.textContent = '收起解析';
          if (typeof onRevealQuestion === 'function') {
            onRevealQuestion(num, root.querySelector(`[data-fa-mcq-q="${num}"]`));
          }
          if (typeof onEvidencePara === 'function') onEvidencePara(num);
        } else {
          session.revealedItems.delete(key);
          if (box) box.style.display = 'none';
          btn.textContent = '查看解析';
        }
        refreshQuestionCardFeedback(root, num, nowShow);
      });
    });
  }

  /* ---------- 3. Cloze Section (Q26–35) ---------- */
  function renderClozeSection(host) {
    const cloze = paper.part3_reading?.sectionA_cloze || {};
    const wordBank = cloze.wordBank || [];
    const questions = cloze.questions || [];
    const wordByLetter = new Map(wordBank.map((w) => [w.letter, w]));
    const qByNum = new Map(questions.map((q) => [Number(q.num), q]));
    const showAnalysis = session.mode === 'practice' && session.revealedItems.has('cloze-all');

    // Default focus on first unanswered blank
    if (!session.activeClozeNum) {
      const firstEmpty = questions.find((q) => !session.answers[q.num]);
      session.activeClozeNum = firstEmpty ? Number(firstEmpty.num) : 26;
    }

    // Build passage with interactive blank slots replacing {{26}}..{{35}}
    const rawPassage = escapeHtml(cloze.passage || '');
    const passageHtml = rawPassage
      .replace(/\{\{(\d+)\}\}/g, (_, numStr) => {
        const n = Number(numStr);
        const letter = session.answers[n] || '';
        const wordObj = letter ? wordByLetter.get(letter) : null;
        return `<button type="button" class="cloze-blank" data-cloze-num="${n}" data-q-anchor="${n}" aria-label="第 ${n} 题选词槽">
          <span class="cloze-num">${n}</span>
          <span class="cloze-val">${wordObj ? `${letter}. ${escapeHtml(wordObj.word)}` : '点击选词'}</span>
        </button>`;
      })
      .split(/\n+/)
      .map((p) => `<p class="passage-para">${p}</p>`)
      .join('');

    host.innerHTML = `
      <div class="split-pane" id="cloze-split" data-mobile-view="${session.mobileSplitView}" style="--split-left-pct: ${session.splitLeftPct}%;">
        <div class="split-mobile-bar">
          <span style="font-weight:600; font-size:0.86rem;">选词填空视图</span>
          <div class="tabs">
            <button type="button" class="tab-btn ${session.mobileSplitView === 'drawer' ? 'active' : ''}" data-mobile-mode="drawer">分屏</button>
            <button type="button" class="tab-btn ${session.mobileSplitView === 'passage' ? 'active' : ''}" data-mobile-mode="passage">看文章</button>
            <button type="button" class="tab-btn ${session.mobileSplitView === 'questions' ? 'active' : ''}" data-mobile-mode="questions">看词库</button>
          </div>
        </div>

        <div class="split-left" id="cloze-passage-pane">
          <div class="row-between" style="margin-bottom: 12px;">
            <h2 class="card-title">Part III Section A · 选词填空 (Q26–35)</h2>
            <div class="row-wrap">
              ${
                session.mode === 'practice' && cloze.passageZh
                  ? `<button type="button" class="bilingual-toggle ${session.showBilingual ? 'active' : ''}" data-toggle-bilingual aria-pressed="${session.showBilingual}">
                      ${session.showBilingual ? '🌐 隐藏中文译文' : '🌐 显示中文译文'}
                    </button>`
                  : ''
              }
              <span class="tag">每题 3.55 分</span>
            </div>
          </div>
          ${cloze.directions ? `<div class="passage-directions">${escapeHtml(cloze.directions)}</div>` : ''}
          <div class="passage-body" id="cloze-passage-text">${passageHtml}</div>
          ${
            session.mode === 'practice' && cloze.passageZh
              ? `<div class="bilingual-zh" ${session.showBilingual ? '' : 'hidden'} style="margin-top: 14px; white-space: pre-line;">
                  <strong style="display:block; margin-bottom:4px;">📖 短文参考译文：</strong>
                  ${escapeHtml(cloze.passageZh)}
                </div>`
              : ''
          }
        </div>

        <div class="split-divider" id="cloze-divider" role="separator" aria-orientation="vertical" aria-label="拖动调整左右栏宽"></div>

        <div class="split-right stack">
          <div class="card card-compact">
            <div class="row-between" style="margin-bottom: 8px;">
              <div>
                <h3 class="card-title" style="font-size:0.98rem;">词库 (15 选 10)</h3>
                <div class="text-muted" style="font-size: 0.82rem;">
                  点空白槽再点词，或先点词再点空白槽；点击已填槽可撤回
                </div>
              </div>
              <div class="row-wrap">
                <span class="badge badge-primary" id="cloze-focus-pill">当前槽位：Q${session.activeClozeNum}</span>
                ${
                  session.mode === 'practice'
                    ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-cloze-reveal">
                        ${showAnalysis ? '收起解析' : '查看解析与词性'}
                      </button>`
                    : ''
                }
              </div>
            </div>

            <div class="word-bank-grid" id="cloze-word-bank">
              ${wordBank
                .map(
                  (w) => `
                <button type="button" class="word-chip" data-bank-letter="${escapeHtml(w.letter)}">
                  <span>
                    <span class="word-chip-letter">${escapeHtml(w.letter)}</span>
                    <span class="word-chip-word">${escapeHtml(w.word)}</span>
                    ${
                      showAnalysis && (w.pos || w.meaning)
                        ? `<span class="text-muted" style="display:block;font-size:0.76rem;margin-top:2px;">${escapeHtml(w.pos || '')} ${escapeHtml(w.meaning || '')}</span>`
                        : ''
                    }
                  </span>
                  <span class="word-chip-used-tag" data-bank-used-tag="${escapeHtml(w.letter)}" style="display:none;"></span>
                </button>
              `
                )
                .join('')}
            </div>
          </div>

          <div class="card card-compact">
            <div class="row-between" style="margin-bottom: 8px;">
              <strong style="font-size: 0.9rem;">题号快速定位 & 疑难标星</strong>
              <span class="text-muted" style="font-size: 0.8rem;">点击星号收藏疑难题</span>
            </div>
            <div class="stack-sm" id="cloze-q-strip">
              ${questions
                .map((q) => {
                  const n = Number(q.num);
                  const flagged = isBookmarkedOrFlagged(n);
                  return `
                    <div class="row-between" style="padding: 6px 8px; border-radius: 8px; background: var(--bg-surface-2);">
                      <button type="button" class="btn btn-ghost btn-sm" data-focus-cloze="${n}" style="min-height:34px;">
                        <strong class="font-mono">Q${n}</strong>
                        <span data-cloze-summary="${n}" class="text-secondary" style="margin-left:6px;">未填</span>
                      </button>
                      <button type="button" class="q-flag-btn ${flagged ? 'active' : ''}" data-flag-cloze="${n}" style="min-height:34px;min-width:34px;">
                        ${flagged ? '★' : '☆'}
                      </button>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>

          ${
            session.mode === 'practice'
              ? `
            <div class="card card-compact" id="cloze-analysis-card" style="${showAnalysis ? '' : 'display:none;'}">
              <h3 class="card-title" style="margin-bottom: 10px;">选词填空逐题保姆级解析</h3>
              <div class="stack-sm">
                ${questions
                  .map((q) => {
                    const w = wordByLetter.get(q.answer);
                    return `
                      <div style="padding-top: 8px; border-top: 1px dashed var(--border-subtle);">
                        <div class="row-wrap" style="gap: 6px; margin-bottom: 4px;">
                          <strong>Q${q.num}：${escapeHtml(q.answer)}. ${escapeHtml(w?.word || '')}</strong>
                          ${w?.pos ? `<span class="tag">${escapeHtml(w.pos)}</span>` : ''}
                          ${w?.meaning ? `<span class="text-secondary" style="font-size:0.86rem;">${escapeHtml(w.meaning)}</span>` : ''}
                        </div>
                        <div data-fa-cloze-q="${q.num}"></div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;

    bindSplitPane(host.querySelector('#cloze-split'), host.querySelector('#cloze-divider'));
    hookPopover(host.querySelector('#cloze-passage-text'));
    if (session.mode === 'practice') {
      bindBilingualToggles(host);
      if (showAnalysis) {
        for (const q of questions) {
          const slot = host.querySelector(`[data-fa-cloze-q="${q.num}"]`);
          const w = wordByLetter.get(q.answer);
          mountFriendlyAnalysis(slot, q, 'cloze', {
            evidenceText: cloze.passage || '',
            wordBankItem: w || null,
          });
        }
      }
    }

    function findBlankUsingLetter(letter) {
      for (const q of questions) {
        if (session.answers[q.num] === letter) return Number(q.num);
      }
      return null;
    }

    function syncClozeUI() {
      const revealed = session.mode === 'practice' && session.revealedItems.has('cloze-all');
      const focusPill = host.querySelector('#cloze-focus-pill');
      if (focusPill) {
        focusPill.textContent = session.selectedBankLetter
          ? `已选词：${session.selectedBankLetter} → 请点空白槽`
          : `当前槽位：Q${session.activeClozeNum || 26}`;
      }

      // Sync blanks
      host.querySelectorAll('.cloze-blank').forEach((btn) => {
        const n = Number(btn.getAttribute('data-cloze-num'));
        const letter = session.answers[n] || '';
        const wordObj = letter ? wordByLetter.get(letter) : null;
        const valSpan = btn.querySelector('.cloze-val');
        if (valSpan) {
          valSpan.textContent = wordObj ? `${letter}. ${wordObj.word}` : '点击选词';
        }
        btn.classList.toggle('active', session.activeClozeNum === n);
        btn.classList.toggle('filled', Boolean(letter) && !revealed);
        btn.classList.remove('correct', 'wrong');
        if (revealed) {
          const correctLetter = qByNum.get(n)?.answer;
          if (letter && letter === correctLetter) btn.classList.add('correct');
          else btn.classList.add('wrong');
        }
      });

      // Sync bank chips
      host.querySelectorAll('.word-chip').forEach((chip) => {
        const letter = chip.getAttribute('data-bank-letter');
        const usedAt = findBlankUsingLetter(letter);
        chip.classList.toggle('used', usedAt !== null);
        chip.classList.toggle('selected', session.selectedBankLetter === letter);
        const tag = chip.querySelector(`[data-bank-used-tag="${CSS.escape(letter)}"]`);
        if (tag) {
          if (usedAt !== null) {
            tag.style.display = 'inline-block';
            tag.textContent = `Q${usedAt}`;
          } else {
            tag.style.display = 'none';
          }
        }
      });

      // Sync quick list
      questions.forEach((q) => {
        const n = Number(q.num);
        const letter = session.answers[n] || '';
        const w = letter ? wordByLetter.get(letter) : null;
        const sumEl = host.querySelector(`[data-cloze-summary="${n}"]`);
        if (sumEl) {
          sumEl.textContent = w ? `${letter}. ${w.word}` : '未填';
        }
      });

      updateToolbarProgress();
    }

    function placeWordInBlank(num, letter) {
      // Remove letter from any previous blank so each word is used at most once
      const prevOwner = findBlankUsingLetter(letter);
      if (prevOwner !== null && prevOwner !== num) {
        delete session.answers[prevOwner];
      }
      session.answers[num] = letter;
      session.selectedBankLetter = null;

      // Auto-advance active blank to next unanswered slot
      const nextEmpty = questions.find((q) => Number(q.num) > num && !session.answers[q.num])
        || questions.find((q) => !session.answers[q.num]);
      if (nextEmpty) {
        session.activeClozeNum = Number(nextEmpty.num);
      }
      scheduleDraftSave(true);
      syncClozeUI();
    }

    // Blank clicks
    host.querySelectorAll('.cloze-blank').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const num = Number(btn.getAttribute('data-cloze-num'));
        if (session.selectedBankLetter) {
          placeWordInBlank(num, session.selectedBankLetter);
          return;
        }
        // Clicking an already-filled blank clears it for quick undo
        if (session.answers[num]) {
          delete session.answers[num];
          session.activeClozeNum = num;
          scheduleDraftSave(true);
          syncClozeUI();
          return;
        }
        session.activeClozeNum = num;
        syncClozeUI();
      });
    });

    // Word bank chip clicks
    host.querySelectorAll('.word-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const letter = chip.getAttribute('data-bank-letter');
        const usedAt = findBlankUsingLetter(letter);

        // Clicking a used word frees it cleanly
        if (usedAt !== null && !session.activeClozeNum) {
          delete session.answers[usedAt];
          session.activeClozeNum = usedAt;
          scheduleDraftSave(true);
          syncClozeUI();
          return;
        }

        if (usedAt !== null && usedAt === session.activeClozeNum) {
          delete session.answers[usedAt];
          scheduleDraftSave(true);
          syncClozeUI();
          return;
        }

        if (session.activeClozeNum) {
          placeWordInBlank(session.activeClozeNum, letter);
        } else {
          session.selectedBankLetter = session.selectedBankLetter === letter ? null : letter;
          syncClozeUI();
        }
      });
    });

    // Quick focus & flag buttons
    host.querySelectorAll('[data-focus-cloze]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const n = Number(btn.getAttribute('data-focus-cloze'));
        session.activeClozeNum = n;
        session.selectedBankLetter = null;
        syncClozeUI();
        host.querySelector(`[data-cloze-num="${n}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });

    host.querySelectorAll('[data-flag-cloze]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const n = Number(btn.getAttribute('data-flag-cloze'));
        const nowFlagged = handleToggleFlag(n);
        btn.classList.toggle('active', nowFlagged);
        btn.textContent = nowFlagged ? '★' : '☆';
      });
    });

    host.querySelector('#btn-cloze-reveal')?.addEventListener('click', () => {
      if (session.revealedItems.has('cloze-all')) {
        session.revealedItems.delete('cloze-all');
      } else {
        session.revealedItems.add('cloze-all');
      }
      renderActiveSection();
    });

    syncClozeUI();
  }

  /* ---------- 4. Long Passage Matching (Q36–45) ---------- */
  function renderMatchingSection(host) {
    const matching = paper.part3_reading?.sectionB_matching || {};
    const paragraphs = matching.paragraphs || [];
    const questions = matching.questions || [];
    const paraLabels = paragraphs.map((p) => p.label);

    host.innerHTML = `
      <div class="split-pane" id="matching-split" data-mobile-view="${session.mobileSplitView}" style="--split-left-pct: ${session.splitLeftPct}%;">
        <div class="split-mobile-bar">
          <span style="font-weight:600; font-size:0.86rem;">长篇匹配视图</span>
          <div class="tabs">
            <button type="button" class="tab-btn ${session.mobileSplitView === 'drawer' ? 'active' : ''}" data-mobile-mode="drawer">分屏抽屉</button>
            <button type="button" class="tab-btn ${session.mobileSplitView === 'passage' ? 'active' : ''}" data-mobile-mode="passage">看原文</button>
            <button type="button" class="tab-btn ${session.mobileSplitView === 'questions' ? 'active' : ''}" data-mobile-mode="questions">看题目</button>
          </div>
        </div>

        <div class="split-left" id="matching-passage-pane">
          <div class="row-between" style="margin-bottom: 10px;">
            <span class="badge badge-primary">Part III Section B · 长篇匹配</span>
            <div class="row-wrap">
              ${
                session.mode === 'practice' && paragraphs.some((p) => Boolean(p.zh))
                  ? `<button type="button" class="bilingual-toggle ${session.showBilingual ? 'active' : ''}" data-toggle-bilingual aria-pressed="${session.showBilingual}">
                      ${session.showBilingual ? '🌐 隐藏中文译文' : '🌐 显示中文译文'}
                    </button>`
                  : ''
              }
              <span class="tag">每题 7.1 分 · 共 ${paragraphs.length} 段</span>
            </div>
          </div>
          ${matching.directions ? `<div class="passage-directions">${escapeHtml(matching.directions)}</div>` : ''}
          ${matching.title ? `<h2 class="passage-title">${escapeHtml(matching.title)}</h2>` : ''}
          <div class="passage-body" id="matching-passage-body">
            ${paragraphs
              .map(
                (p) => `
              <div class="passage-para" data-para-label="${escapeHtml(p.label)}">
                <div><span class="para-label-pill para-label">${escapeHtml(p.label)}</span>${escapeHtml(p.en || '')}</div>
                ${
                  session.mode === 'practice' && p.zh
                    ? `<div class="bilingual-zh" ${session.showBilingual ? '' : 'hidden'}>${escapeHtml(p.zh)}</div>`
                    : ''
                }
              </div>
            `
              )
              .join('')}
          </div>
        </div>

        <div class="split-divider" id="matching-divider" role="separator" aria-orientation="vertical" aria-label="拖动调整左右栏宽"></div>

        <div class="split-right" id="matching-questions-pane">
          ${questions
            .map((q) => {
              const num = Number(q.num);
              const sel = session.answers[num] || '';
              const flagged = isBookmarkedOrFlagged(num);
              const isRevealed = session.mode === 'practice' && session.revealedItems.has(`m-${num}`);
              return `
                <div class="q-card ${flagged ? 'q-flagged' : ''}" data-q-anchor="${num}" data-m-card="${num}">
                  <div class="q-card-header">
                    <span class="q-num ${sel ? 'answered' : ''}" data-m-badge="${num}">${num}</span>
                    <div class="q-stem">${escapeHtml(q.statement || '')}</div>
                    <div class="q-actions">
                      ${
                        session.mode === 'practice'
                          ? `<button type="button" class="btn btn-ghost btn-sm" data-toggle-m-analysis="${num}" data-m-ans="${escapeHtml(q.answer)}">
                              ${isRevealed ? '收起解析' : '查看解析'}
                            </button>`
                          : ''
                      }
                      <button type="button" class="q-flag-btn ${flagged ? 'active' : ''}" data-flag-m="${num}" title="标星疑难">
                        ${flagged ? '★' : '☆'}
                      </button>
                    </div>
                  </div>

                  <div class="letter-picker" role="radiogroup" aria-label="第 ${num} 题段落选择">
                    ${paraLabels
                      .map((L) => {
                        let cls = '';
                        if (isRevealed) {
                          if (L === q.answer) cls = 'correct';
                          else if (sel === L && L !== q.answer) cls = 'wrong';
                        } else if (sel === L) {
                          cls = 'selected';
                        }
                        return `<button type="button" class="letter-pill ${cls}" data-m-pick="${num}:${escapeHtml(L)}">${escapeHtml(L)}</button>`;
                      })
                      .join('')}
                  </div>

                  ${
                    session.mode === 'practice'
                      ? `
                    <div data-m-analysis-box="${num}" style="margin-top: 10px; ${isRevealed ? '' : 'display:none;'}">
                      <div class="row-between" style="margin-bottom: 6px;">
                        <strong>对应段落：${escapeHtml(q.answer)} 段</strong>
                        <button type="button" class="btn btn-ghost btn-sm" data-jump-para="${escapeHtml(q.answer)}" style="min-height:30px;">定位原文 ${escapeHtml(q.answer)} 段 ↗</button>
                      </div>
                      <div data-fa-matching-q="${num}"></div>
                    </div>
                  `
                      : ''
                  }
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;

    bindSplitPane(host.querySelector('#matching-split'), host.querySelector('#matching-divider'));
    hookPopover(host.querySelector('#matching-passage-body'));
    if (session.mode === 'practice') {
      bindBilingualToggles(host);
    }

    const matchingQByNum = new Map(questions.map((q) => [Number(q.num), q]));
    const matchingParaByLabel = new Map(paragraphs.map((p) => [p.label, p.en || '']));

    function mountMatchingFriendly(num) {
      const q = matchingQByNum.get(num);
      const slot = host.querySelector(`[data-fa-matching-q="${num}"]`);
      if (!q || !slot) return;
      mountFriendlyAnalysis(slot, q, 'matching', {
        evidenceText: q.evidenceQuote || matchingParaByLabel.get(q.answer) || '',
      });
    }

    if (session.mode === 'practice') {
      for (const q of questions) {
        if (session.revealedItems.has(`m-${q.num}`)) {
          mountMatchingFriendly(Number(q.num));
        }
      }
    }

    function highlightParagraph(label) {
      host.querySelectorAll('#matching-passage-body .passage-para').forEach((p) => {
        p.classList.toggle('evidence-active', p.getAttribute('data-para-label') === label);
      });
      const target = host.querySelector(`#matching-passage-body [data-para-label="${CSS.escape(label)}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    // Paragraph letter selection
    host.querySelectorAll('[data-m-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [numStr, letter] = btn.getAttribute('data-m-pick').split(':');
        const num = Number(numStr);
        session.answers[num] = letter;
        const card = host.querySelector(`[data-m-card="${num}"]`);
        card?.querySelector(`[data-m-badge="${num}"]`)?.classList.add('answered');
        const isRev = session.mode === 'practice' && session.revealedItems.has(`m-${num}`);
        const ans = qMetaMap.get(num)?.answer;
        card?.querySelectorAll('.letter-pill').forEach((pill) => {
          const [, l] = pill.getAttribute('data-m-pick').split(':');
          pill.classList.remove('selected', 'correct', 'wrong');
          if (isRev) {
            if (l === ans) pill.classList.add('correct');
            else if (l === letter && l !== ans) pill.classList.add('wrong');
          } else if (l === letter) {
            pill.classList.add('selected');
          }
        });
        updateToolbarProgress();
        scheduleDraftSave(true);
      });
    });

    // Flag toggle
    host.querySelectorAll('[data-flag-m]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number(btn.getAttribute('data-flag-m'));
        const nowFlagged = handleToggleFlag(num);
        btn.classList.toggle('active', nowFlagged);
        btn.textContent = nowFlagged ? '★' : '☆';
        host.querySelector(`[data-m-card="${num}"]`)?.classList.toggle('q-flagged', nowFlagged);
      });
    });

    // Practice analysis toggle & jump to paragraph
    host.querySelectorAll('[data-toggle-m-analysis]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const num = Number(btn.getAttribute('data-toggle-m-analysis'));
        const ans = btn.getAttribute('data-m-ans');
        const key = `m-${num}`;
        const box = host.querySelector(`[data-m-analysis-box="${num}"]`);
        const nowShow = !session.revealedItems.has(key);
        if (nowShow) {
          session.revealedItems.add(key);
          if (box) box.style.display = 'block';
          btn.textContent = '收起解析';
          mountMatchingFriendly(num);
          if (ans) highlightParagraph(ans);
        } else {
          session.revealedItems.delete(key);
          if (box) box.style.display = 'none';
          btn.textContent = '查看解析';
        }
        const sel = session.answers[num] || '';
        const card = host.querySelector(`[data-m-card="${num}"]`);
        card?.querySelectorAll('.letter-pill').forEach((pill) => {
          const [, l] = pill.getAttribute('data-m-pick').split(':');
          pill.classList.remove('selected', 'correct', 'wrong');
          if (nowShow) {
            if (l === ans) pill.classList.add('correct');
            else if (l === sel && l !== ans) pill.classList.add('wrong');
          } else if (l === sel) {
            pill.classList.add('selected');
          }
        });
      });
    });

    host.querySelectorAll('[data-jump-para]').forEach((btn) => {
      btn.addEventListener('click', () => {
        highlightParagraph(btn.getAttribute('data-jump-para'));
      });
    });
  }

  /* ---------- 5. Careful Reading (Q46–55) ---------- */
  function renderCarefulSection(host) {
    const careful = paper.part3_reading?.sectionC_careful || {};
    const passages = careful.passages || [];
    const idx = Math.min(session.carefulPassageIdx, Math.max(0, passages.length - 1));
    session.carefulPassageIdx = idx;
    const curPassage = passages[idx] || { paragraphs: [], questions: [] };

    host.innerHTML = `
      <div class="stack-sm">
        <div class="row-between">
          <div class="tabs" role="tablist" aria-label="仔细阅读篇目切换">
            ${passages
              .map((p, i) => {
                const qs = p.questions || [];
                const rangeStr = qs.length > 0 ? `Q${qs[0].num}–${qs[qs.length - 1].num}` : `#${i + 1}`;
                const doneCnt = qs.filter((q) => Boolean(session.answers[q.num])).length;
                return `<button type="button" class="tab-btn ${i === idx ? 'active' : ''}" data-careful-idx="${i}">
                  Passage ${i + 1} (${rangeStr}) · ${doneCnt}/${qs.length}
                </button>`;
              })
              .join('')}
          </div>
          <span class="tag">每题 14.2 分 · 高分值核心板块</span>
        </div>

        <div class="split-pane" id="careful-split" data-mobile-view="${session.mobileSplitView}" style="--split-left-pct: ${session.splitLeftPct}%;">
          <div class="split-mobile-bar">
            <span style="font-weight:600; font-size:0.86rem;">Passage ${idx + 1} 视图</span>
            <div class="tabs">
              <button type="button" class="tab-btn ${session.mobileSplitView === 'drawer' ? 'active' : ''}" data-mobile-mode="drawer">分屏抽屉</button>
              <button type="button" class="tab-btn ${session.mobileSplitView === 'passage' ? 'active' : ''}" data-mobile-mode="passage">看原文</button>
              <button type="button" class="tab-btn ${session.mobileSplitView === 'questions' ? 'active' : ''}" data-mobile-mode="questions">看题目</button>
            </div>
          </div>

          <div class="split-left" id="careful-passage-pane">
            ${careful.directions && idx === 0 ? `<div class="passage-directions">${escapeHtml(careful.directions)}</div>` : ''}
            <div class="row-between" style="margin-bottom: 12px;">
              <h2 class="passage-title" style="margin: 0;">Passage ${idx + 1}</h2>
              ${
                session.mode === 'practice' && Array.isArray(curPassage.paragraphsZh) && curPassage.paragraphsZh.some(Boolean)
                  ? `<button type="button" class="bilingual-toggle ${session.showBilingual ? 'active' : ''}" data-toggle-bilingual aria-pressed="${session.showBilingual}">
                      ${session.showBilingual ? '🌐 隐藏中文译文' : '🌐 显示中文译文'}
                    </button>`
                  : ''
              }
            </div>
            <div class="passage-body" id="careful-passage-body">
              ${(curPassage.paragraphs || [])
                .map((para, pIdx) => {
                  const zhText = Array.isArray(curPassage.paragraphsZh) ? curPassage.paragraphsZh[pIdx] || '' : '';
                  return `
                <div class="passage-para" data-careful-para="${pIdx + 1}">
                  <div><span class="para-label-pill para-label">${pIdx + 1}</span>${escapeHtml(para)}</div>
                  ${
                    session.mode === 'practice' && zhText
                      ? `<div class="bilingual-zh" ${session.showBilingual ? '' : 'hidden'}>${escapeHtml(zhText)}</div>`
                      : ''
                  }
                </div>
              `;
                })
                .join('')}
            </div>
          </div>

          <div class="split-divider" id="careful-divider" role="separator" aria-orientation="vertical" aria-label="拖动调整左右栏宽"></div>

          <div class="split-right" id="careful-questions-pane">
            ${(curPassage.questions || [])
              .map((q) =>
                renderMcqCardHtml(q, {
                  showPracticeReveal: true,
                  revealed: session.mode === 'practice' && session.revealedItems.has(`q-${q.num}`),
                })
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    host.querySelectorAll('[data-careful-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        session.carefulPassageIdx = Number(btn.getAttribute('data-careful-idx'));
        scheduleDraftSave(true);
        renderActiveSection();
      });
    });

    bindSplitPane(host.querySelector('#careful-split'), host.querySelector('#careful-divider'));
    hookPopover(host.querySelector('#careful-passage-body'));
    if (session.mode === 'practice') {
      bindBilingualToggles(host);
    }

    const carefulQByNum = new Map((curPassage.questions || []).map((q) => [Number(q.num), q]));
    const mountCarefulFriendly = (qNum, slotEl) => {
      const qObj = carefulQByNum.get(qNum);
      if (!qObj || !slotEl) return;
      const evIdx = Number(qObj.evidencePara || 0) - 1;
      const evParaText =
        evIdx >= 0 && Array.isArray(curPassage.paragraphs) ? curPassage.paragraphs[evIdx] || '' : '';
      mountFriendlyAnalysis(slotEl, qObj, 'careful', { evidenceText: evParaText });
    };

    if (session.mode === 'practice') {
      for (const qObj of curPassage.questions || []) {
        if (session.revealedItems.has(`q-${qObj.num}`)) {
          mountCarefulFriendly(Number(qObj.num), host.querySelector(`[data-fa-mcq-q="${qObj.num}"]`));
        }
      }
    }

    bindMcqInteractions(host.querySelector('#careful-questions-pane'), {
      onRevealQuestion: (qNum, slotEl) => {
        mountCarefulFriendly(qNum, slotEl);
      },
      onEvidencePara: (qNum) => {
        const qObj = carefulQByNum.get(qNum);
        const evPara = Number(qObj?.evidencePara || 0);
        if (evPara > 0) {
          host.querySelectorAll('#careful-passage-body .passage-para').forEach((p) => {
            p.classList.toggle('evidence-active', Number(p.getAttribute('data-careful-para')) === evPara);
          });
          host
            .querySelector(`#careful-passage-body [data-careful-para="${evPara}"]`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      },
    });
  }

  /* ---------- 6. Translation Section (Part IV) ---------- */
  function renderTranslationSection(host) {
    const tr = paper.part4_translation || {};
    const showRef = session.revealedItems.has('translation-ref');

    host.innerHTML = `
      <div class="page-container narrow stack" style="padding: 4px 0 36px;">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Part IV · Translation (汉译英)</h2>
            <span class="badge badge-primary">建议时长 30 分钟 · 占分 15% (106.5 分)</span>
          </div>
          ${tr.directions ? `<div class="passage-directions">${escapeHtml(tr.directions)}</div>` : ''}

          <div class="card card-compact" style="background: var(--bg-paper); margin-bottom: 16px;">
            <div class="form-label" style="margin-bottom: 6px;">中文原文：</div>
            <div style="font-size: calc(var(--passage-font-size) * 1.02); line-height: 1.9; color: var(--text-primary);">
              ${escapeHtml(tr.sourceZh || '')}
            </div>
          </div>

          <label for="translation-textarea" class="form-label" style="display:block; margin-bottom: 8px;">
            英文译文作答区（自动保存）：
          </label>
          <textarea id="translation-textarea" class="textarea essay-editor" style="min-height: 240px;"
            placeholder="Type your English translation here..." spellcheck="false">${escapeHtml(session.translationText)}</textarea>

          <div class="word-counter-bar" id="translation-word-bar"></div>
        </div>

        ${
          session.mode === 'practice'
            ? `
          <div class="card">
            <div class="row-between">
              <div>
                <strong>专项练习参考译文与关键词组</strong>
                <div class="text-muted" style="font-size: 0.84rem;">核对核心短语表达与长难句拆分</div>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-toggle-tr-ref">
                ${showRef ? '收起解析' : '查看参考译文'}
              </button>
            </div>
            <div id="translation-ref-panel" style="margin-top: 14px; ${showRef ? '' : 'display:none;'}">
              <div class="analysis-box">
                <div style="font-weight:700; margin-bottom:6px;">参考译文</div>
                <div class="passage-body">${escapeHtml(tr.referenceEn || '暂无参考译文')}</div>
              </div>
              ${
                Array.isArray(tr.keyPhrases) && tr.keyPhrases.length > 0
                  ? `<div class="row-wrap" style="margin-top: 12px;">
                      <strong>核心词组：</strong>
                      ${tr.keyPhrases.map((kp) => `<span class="tag">${escapeHtml(kp)}</span>`).join('')}
                    </div>`
                  : ''
              }
              ${tr.analysis ? `<div class="text-secondary" style="margin-top:10px; font-size:0.9rem;">${escapeHtml(tr.analysis)}</div>` : ''}
            </div>
          </div>
        `
            : ''
        }
      </div>
    `;

    const ta = host.querySelector('#translation-textarea');
    const bar = host.querySelector('#translation-word-bar');
    if (showRef) hookPopover(host.querySelector('#translation-ref-panel'));

    function updateCounter() {
      const words = countEnglishWords(ta.value);
      bar.innerHTML = `
        <span>译文词数：<strong class="font-mono" style="font-size:1.05rem;">${words}</strong> words</span>
        <span class="badge">${words >= 80 ? '✓ 篇幅完整' : '建议完整覆盖每句核心语义'}</span>
      `;
    }

    updateCounter();
    ta?.addEventListener('input', () => {
      session.translationText = ta.value;
      updateCounter();
      scheduleDraftSave(false);
    });

    host.querySelector('#btn-toggle-tr-ref')?.addEventListener('click', (e) => {
      const panel = host.querySelector('#translation-ref-panel');
      if (session.revealedItems.has('translation-ref')) {
        session.revealedItems.delete('translation-ref');
        panel.style.display = 'none';
        e.currentTarget.textContent = '查看参考译文';
      } else {
        session.revealedItems.add('translation-ref');
        panel.style.display = 'block';
        e.currentTarget.textContent = '收起解析';
        hookPopover(panel);
      }
    });
  }

  /* ========================================================================
     Split-Pane Draggable Divider (PC + iPad Touch) & Mobile Drawer Toggle
     ======================================================================== */

  function bindSplitPane(splitEl, dividerEl) {
    if (!splitEl) return;

    // Mobile/Portrait (<900px) mode tabs
    splitEl.querySelectorAll('[data-mobile-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mobile-mode') || 'drawer';
        session.mobileSplitView = mode;
        splitEl.setAttribute('data-mobile-view', mode);
        splitEl.querySelectorAll('[data-mobile-mode]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    // Desktop & iPad Landscape draggable divider
    if (!dividerEl) return;
    let dragging = false;

    const onMove = (e) => {
      if (!dragging) return;
      const rect = splitEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.max(30, Math.min(70, pct));
      session.splitLeftPct = Math.round(clamped * 10) / 10;
      splitEl.style.setProperty('--split-left-pct', `${session.splitLeftPct}%`);
    };

    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      dividerEl.classList.remove('dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    dividerEl.addEventListener('pointerdown', (e) => {
      dragging = true;
      dividerEl.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      dividerEl.setPointerCapture?.(e.pointerId);
    });

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    activeWindowListeners.push([window, 'pointermove', onMove]);
    activeWindowListeners.push([window, 'pointerup', onUp]);
    activeWindowListeners.push([window, 'pointercancel', onUp]);
  }

  /* ========================================================================
     Entry Point Logic
     ======================================================================== */

  if (isPractice) {
    if (existingDraft && existingDraft.paperId === paper.id) {
      hydrateFromDraft(existingDraft);
      showToast('已恢复上次专项练习进度', 'info', 2000);
    } else {
      session.activeTab = practiceSection === 'writing_translation' ? 'writing' : practiceSection;
    }
    beginSession();
  } else if (params.resume === '1' && existingDraft && existingDraft.paperId === paper.id) {
    hydrateFromDraft(existingDraft);
    showToast('已恢复上次模考进度', 'info', 2000);
    beginSession();
  } else {
    renderPreStartScreen();
  }

  return fullCleanup;
}
