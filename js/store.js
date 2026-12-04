/**
 * LocalStorage persistence for CET-4 Hub.
 * Single source of truth for study state, drafts, history, mistakes, bookmarks, vocab, and settings.
 */

export const STORAGE_KEY = 'cet4_hub_v1';

const VALID_THEMES = new Set(['light', 'sepia', 'dark']);
const VALID_FONTS = new Set(['sm', 'md', 'lg', 'xl']);

function createDefaultState() {
  return {
    theme: 'light',
    fontSize: 'md',
    settings: {
      aiEndpoint: '',
      aiKey: '',
      aiModel: '',
      gistToken: '',
      gistId: '',
      lastSyncAt: '',
    },
    drafts: {},
    history: [],
    mistakes: {},
    bookmarks: {},
    vocab: [],
  };
}

let _cachedState = null;

function normalizeState(raw) {
  const def = createDefaultState();
  if (!raw || typeof raw !== 'object') return def;

  const settings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  return {
    theme: VALID_THEMES.has(raw.theme) ? raw.theme : def.theme,
    fontSize: VALID_FONTS.has(raw.fontSize) ? raw.fontSize : def.fontSize,
    settings: {
      aiEndpoint: typeof settings.aiEndpoint === 'string' ? settings.aiEndpoint : '',
      aiKey: typeof settings.aiKey === 'string' ? settings.aiKey : '',
      aiModel: typeof settings.aiModel === 'string' ? settings.aiModel : '',
      gistToken: typeof settings.gistToken === 'string' ? settings.gistToken : '',
      gistId: typeof settings.gistId === 'string' ? settings.gistId : '',
      lastSyncAt: typeof settings.lastSyncAt === 'string' ? settings.lastSyncAt : '',
    },
    drafts: raw.drafts && typeof raw.drafts === 'object' && !Array.isArray(raw.drafts) ? { ...raw.drafts } : {},
    history: Array.isArray(raw.history) ? raw.history.filter(Boolean) : [],
    mistakes: raw.mistakes && typeof raw.mistakes === 'object' && !Array.isArray(raw.mistakes) ? { ...raw.mistakes } : {},
    bookmarks: raw.bookmarks && typeof raw.bookmarks === 'object' && !Array.isArray(raw.bookmarks) ? { ...raw.bookmarks } : {},
    vocab: Array.isArray(raw.vocab) ? raw.vocab.filter((v) => v && typeof v.word === 'string' && v.word.trim()) : [],
  };
}

export function loadState() {
  if (_cachedState) return _cachedState;
  try {
    const text = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!text) {
      _cachedState = createDefaultState();
      return _cachedState;
    }
    _cachedState = normalizeState(JSON.parse(text));
  } catch (err) {
    console.warn('[store] Failed to load state from localStorage, resetting to default:', err);
    _cachedState = createDefaultState();
  }
  return _cachedState;
}

export function saveState(nextState) {
  if (nextState && typeof nextState === 'object') {
    _cachedState = normalizeState(nextState);
  } else if (!_cachedState) {
    _cachedState = loadState();
  }
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(_cachedState));
  } catch (err) {
    console.error('[store] Failed to persist state to localStorage:', err);
  }
  return _cachedState;
}

export function reloadStateFromStorage() {
  _cachedState = null;
  return loadState();
}

// ---------- Drafts ----------

export function getDraft(key) {
  if (!key) return null;
  const state = loadState();
  return state.drafts[key] || null;
}

export function saveDraft(key, draft) {
  if (!key) return null;
  const state = loadState();
  state.drafts[key] = {
    ...(draft || {}),
    updatedAt: new Date().toISOString(),
  };
  saveState();
  return state.drafts[key];
}

export function clearDraft(key) {
  if (!key) return;
  const state = loadState();
  if (key in state.drafts) {
    delete state.drafts[key];
    saveState();
  }
}

// ---------- Attempts & History ----------

function generateAttemptId() {
  return `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function recordAttempt(attempt) {
  const state = loadState();
  const now = new Date().toISOString();
  const normalized = {
    id: attempt?.id || generateAttemptId(),
    paperId: attempt?.paperId || '',
    paperTitle: attempt?.paperTitle || attempt?.paperId || '',
    mode: attempt?.mode || 'strict',
    section: attempt?.section || 'all',
    timestamp: attempt?.timestamp || now,
    durationSec: Number.isFinite(attempt?.durationSec) ? attempt.durationSec : 0,
    answers: attempt?.answers ? { ...attempt.answers } : {},
    flagged: Array.isArray(attempt?.flagged) ? [...attempt.flagged] : [],
    writingText: typeof attempt?.writingText === 'string' ? attempt.writingText : (attempt?.answers?.writing || ''),
    translationText: typeof attempt?.translationText === 'string' ? attempt.translationText : (attempt?.answers?.translation || ''),
    subjectiveScores: attempt?.subjectiveScores ? { ...attempt.subjectiveScores } : {},
    aiGrades: attempt?.aiGrades ? { ...attempt.aiGrades } : {},
    score: attempt?.score || null,
  };

  const existingIdx = state.history.findIndex((h) => h.id === normalized.id);
  if (existingIdx >= 0) {
    state.history[existingIdx] = normalized;
  } else {
    state.history.push(normalized);
  }

  // Auto-add wrong items to mistakes
  const wrongItems = normalized.score?.wrongItems || attempt?.wrongItems || [];
  if (Array.isArray(wrongItems)) {
    for (const item of wrongItems) {
      if (!item || item.num == null) continue;
      const qKey = item.qKey || `${normalized.paperId}::${item.num}`;
      const prev = state.mistakes[qKey];
      const stemText = item.stem || item.questionText || prev?.stem || prev?.questionText || '';
      const correctAns = item.correctAnswer ?? item.answer ?? prev?.correctAnswer ?? prev?.answer ?? '';
      state.mistakes[qKey] = {
        qKey,
        paperId: item.paperId || normalized.paperId,
        paperTitle: item.paperTitle || normalized.paperTitle,
        num: Number(item.num),
        type: item.type || inferQuestionType(Number(item.num)),
        section: item.section || '',
        userAnswer: item.userAnswer ?? '',
        answer: correctAns,
        correctAnswer: correctAns,
        stem: stemText,
        questionText: stemText,
        options: item.options || prev?.options || null,
        analysis: item.analysis || prev?.analysis || '',
        analysisStructured: item.analysisStructured || prev?.analysisStructured || null,
        note: prev?.note || '',
        wrongCount: (prev?.wrongCount || 0) + 1,
        addedAt: prev?.addedAt || now,
        updatedAt: now,
      };
    }
  }

  // Unlock any strict-mode pending vocab items for this paper
  if (normalized.paperId && Array.isArray(state.vocab)) {
    for (const v of state.vocab) {
      if (v.paperId === normalized.paperId && v.pendingReveal) {
        v.pendingReveal = false;
      }
    }
  }

  saveState();
  return normalized;
}

export function updateAttempt(attemptId, patch) {
  if (!attemptId) return null;
  const state = loadState();
  const idx = state.history.findIndex((h) => h.id === attemptId);
  if (idx < 0) return null;
  state.history[idx] = {
    ...state.history[idx],
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  saveState();
  return state.history[idx];
}

export function getAttemptById(attemptId) {
  const state = loadState();
  if (!attemptId) return state.history[state.history.length - 1] || null;
  return state.history.find((h) => h.id === attemptId) || null;
}

export function getPaperStatus(paperId) {
  const state = loadState();
  const matching = state.history.filter((h) => h.paperId === paperId);
  const fullAttempts = matching.filter(
    (h) => !h.section || h.section === 'all' || h.mode === 'strict' || h.mode === 'free'
  );
  let bestScore = null;
  for (const h of fullAttempts) {
    const s = h.score?.total710;
    if (typeof s === 'number' && Number.isFinite(s)) {
      if (bestScore === null || s > bestScore) bestScore = s;
    }
  }
  const inProgress = Object.entries(state.drafts || {}).some(([k, d]) => {
    if (!d) return false;
    return k === paperId || k.startsWith(`${paperId}:`) || k.startsWith(`${paperId}_`) || d.paperId === paperId;
  });

  return {
    done: fullAttempts.length > 0,
    bestScore,
    attempts: matching.length,
    inProgress,
  };
}

// ---------- Bookmarks ----------

export function toggleBookmark(qKey, meta = {}) {
  if (!qKey) return false;
  const state = loadState();
  if (state.bookmarks[qKey]) {
    delete state.bookmarks[qKey];
    saveState();
    return false;
  }
  const now = new Date().toISOString();
  const stemText = meta.stem || meta.questionText || '';
  const correctAns = meta.correctAnswer ?? meta.answer ?? '';
  state.bookmarks[qKey] = {
    qKey,
    paperId: meta.paperId || '',
    paperTitle: meta.paperTitle || '',
    num: meta.num != null ? Number(meta.num) : null,
    type: meta.type || (meta.num != null ? inferQuestionType(Number(meta.num)) : ''),
    section: meta.section || '',
    stem: stemText,
    questionText: stemText,
    options: meta.options || null,
    answer: correctAns,
    correctAnswer: correctAns,
    userAnswer: meta.userAnswer ?? '',
    analysis: meta.analysis || '',
    analysisStructured: meta.analysisStructured || null,
    note: meta.note || '',
    addedAt: now,
    updatedAt: now,
  };
  saveState();
  return true;
}

export function isBookmarked(qKey) {
  if (!qKey) return false;
  const state = loadState();
  return Boolean(state.bookmarks[qKey]);
}

export function updateBookmarkNote(qKey, note) {
  if (!qKey) return;
  const state = loadState();
  if (state.bookmarks[qKey]) {
    state.bookmarks[qKey].note = String(note ?? '');
    state.bookmarks[qKey].updatedAt = new Date().toISOString();
    saveState();
  }
}

// ---------- Mistakes ----------

export function addMistake(qKey, meta = {}) {
  if (!qKey) return null;
  const state = loadState();
  const now = new Date().toISOString();
  const prev = state.mistakes[qKey];
  const stemText = meta.stem || meta.questionText || prev?.stem || prev?.questionText || '';
  const correctAns = meta.correctAnswer ?? meta.answer ?? prev?.correctAnswer ?? prev?.answer ?? '';
  state.mistakes[qKey] = {
    qKey,
    paperId: meta.paperId || prev?.paperId || '',
    paperTitle: meta.paperTitle || prev?.paperTitle || '',
    num: meta.num != null ? Number(meta.num) : (prev?.num ?? null),
    type: meta.type || prev?.type || (meta.num != null ? inferQuestionType(Number(meta.num)) : ''),
    section: meta.section || prev?.section || '',
    userAnswer: meta.userAnswer ?? prev?.userAnswer ?? '',
    answer: correctAns,
    correctAnswer: correctAns,
    stem: stemText,
    questionText: stemText,
    options: meta.options || prev?.options || null,
    analysis: meta.analysis || prev?.analysis || '',
    analysisStructured: meta.analysisStructured || prev?.analysisStructured || null,
    note: meta.note !== undefined ? String(meta.note) : (prev?.note || ''),
    wrongCount: (prev?.wrongCount || 0) + 1,
    addedAt: prev?.addedAt || now,
    updatedAt: now,
  };
  saveState();
  return state.mistakes[qKey];
}

export function removeMistake(qKey) {
  if (!qKey) return;
  const state = loadState();
  if (qKey in state.mistakes) {
    delete state.mistakes[qKey];
    saveState();
  }
}

export function updateMistakeNote(qKey, note) {
  if (!qKey) return;
  const state = loadState();
  if (state.mistakes[qKey]) {
    state.mistakes[qKey].note = String(note ?? '');
    state.mistakes[qKey].updatedAt = new Date().toISOString();
    saveState();
  }
}

// ---------- Vocab ----------

export function addVocab(item) {
  const rawWord = (item?.word || '').trim();
  if (!rawWord) return null;
  const state = loadState();
  const key = rawWord.toLowerCase();
  const now = new Date().toISOString();
  const existing = state.vocab.find((v) => v.word.toLowerCase() === key);

  if (existing) {
    if (item.phonetic && !existing.phonetic) existing.phonetic = item.phonetic;
    if (item.meaning && !existing.meaning) existing.meaning = item.meaning;
    if (item.sentence && !existing.sentence) existing.sentence = item.sentence;
    if (item.paperId && !existing.paperId) existing.paperId = item.paperId;
    if (item.paperTitle && !existing.paperTitle) existing.paperTitle = item.paperTitle;
    if (item.base && !existing.base) existing.base = item.base;
    if (item.pendingReveal === false) existing.pendingReveal = false;
    existing.updatedAt = now;
    saveState();
    return existing;
  }

  const entry = {
    word: rawWord,
    base: (item.base || rawWord).toLowerCase(),
    phonetic: item.phonetic || '',
    meaning: item.meaning || '',
    sentence: item.sentence || '',
    paperId: item.paperId || '',
    paperTitle: item.paperTitle || '',
    pendingReveal: Boolean(item.pendingReveal),
    mastered: false,
    addedAt: now,
    updatedAt: now,
  };
  state.vocab.unshift(entry);
  saveState();
  return entry;
}

export function removeVocab(word) {
  if (!word) return;
  const state = loadState();
  const key = String(word).trim().toLowerCase();
  const next = state.vocab.filter((v) => v.word.toLowerCase() !== key);
  if (next.length !== state.vocab.length) {
    state.vocab = next;
    saveState();
  }
}

export function updateVocab(word, patch = {}) {
  if (!word) return null;
  const state = loadState();
  const key = String(word).trim().toLowerCase();
  const target = state.vocab.find((v) => v.word.toLowerCase() === key);
  if (!target) return null;
  Object.assign(target, patch, { updatedAt: new Date().toISOString() });
  saveState();
  return target;
}

// ---------- Settings ----------

export function getSettings() {
  const state = loadState();
  return {
    ...state.settings,
    theme: state.theme,
    fontSize: state.fontSize,
  };
}

export function updateSettings(patch = {}) {
  const state = loadState();
  if (patch.theme && VALID_THEMES.has(patch.theme)) {
    state.theme = patch.theme;
  }
  if (patch.fontSize && VALID_FONTS.has(patch.fontSize)) {
    state.fontSize = patch.fontSize;
  }
  const settingKeys = ['aiEndpoint', 'aiKey', 'aiModel', 'gistToken', 'gistId', 'lastSyncAt'];
  for (const k of settingKeys) {
    if (k in patch && patch[k] !== undefined) {
      state.settings[k] = String(patch[k]);
    }
  }
  saveState();
  return getSettings();
}

// ---------- Backup Export / Import (Secrets Stripped!) ----------

export function buildSanitizedBackupObject() {
  const state = loadState();
  const safeSettings = {
    aiEndpoint: state.settings.aiEndpoint || '',
    aiModel: state.settings.aiModel || '',
    gistId: state.settings.gistId || '',
    // Explicitly strip aiKey and gistToken so secrets never leave localStorage
  };
  return {
    app: 'cet4-hub',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    theme: state.theme,
    fontSize: state.fontSize,
    settings: safeSettings,
    drafts: state.drafts,
    history: state.history,
    mistakes: state.mistakes,
    bookmarks: state.bookmarks,
    vocab: state.vocab,
  };
}

export function exportBackupJson() {
  return JSON.stringify(buildSanitizedBackupObject(), null, 2);
}

export function mergeBackupData(parsed, { overwrite = false } = {}) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('备份数据格式无效：顶层必须为 JSON 对象。');
  }
  const hasAnyValidField =
    Array.isArray(parsed.history) ||
    Array.isArray(parsed.vocab) ||
    (parsed.mistakes && typeof parsed.mistakes === 'object') ||
    (parsed.bookmarks && typeof parsed.bookmarks === 'object') ||
    (parsed.drafts && typeof parsed.drafts === 'object');
  if (!hasAnyValidField) {
    throw new Error('备份文件缺少有效的学习数据字段（history / mistakes / bookmarks / vocab / drafts）。');
  }

  const state = loadState();
  const localSecrets = {
    aiKey: state.settings.aiKey || '',
    gistToken: state.settings.gistToken || '',
  };

  if (VALID_THEMES.has(parsed.theme)) state.theme = parsed.theme;
  if (VALID_FONTS.has(parsed.fontSize)) state.fontSize = parsed.fontSize;

  if (parsed.settings && typeof parsed.settings === 'object') {
    if (parsed.settings.aiEndpoint) state.settings.aiEndpoint = String(parsed.settings.aiEndpoint);
    if (parsed.settings.aiModel) state.settings.aiModel = String(parsed.settings.aiModel);
    if (parsed.settings.gistId && !state.settings.gistId) state.settings.gistId = String(parsed.settings.gistId);
  }
  // Always retain local secrets
  state.settings.aiKey = localSecrets.aiKey;
  state.settings.gistToken = localSecrets.gistToken;

  if (overwrite) {
    state.drafts = parsed.drafts && typeof parsed.drafts === 'object' ? { ...parsed.drafts } : {};
    state.history = Array.isArray(parsed.history) ? parsed.history.filter(Boolean) : [];
    state.mistakes = parsed.mistakes && typeof parsed.mistakes === 'object' ? { ...parsed.mistakes } : {};
    state.bookmarks = parsed.bookmarks && typeof parsed.bookmarks === 'object' ? { ...parsed.bookmarks } : {};
    state.vocab = Array.isArray(parsed.vocab) ? parsed.vocab.filter((v) => v && v.word) : [];
  } else {
    // Merge history by id
    if (Array.isArray(parsed.history)) {
      const byId = new Map(state.history.map((h) => [h.id || `${h.paperId}_${h.timestamp}`, h]));
      for (const h of parsed.history) {
        if (!h || typeof h !== 'object') continue;
        const id = h.id || `${h.paperId}_${h.timestamp}`;
        const existing = byId.get(id);
        if (!existing || (h.updatedAt && (!existing.updatedAt || h.updatedAt > existing.updatedAt))) {
          byId.set(id, h);
        }
      }
      state.history = Array.from(byId.values()).sort((a, b) =>
        String(a.timestamp || '').localeCompare(String(b.timestamp || ''))
      );
    }

    // Merge mistakes
    if (parsed.mistakes && typeof parsed.mistakes === 'object') {
      for (const [k, m] of Object.entries(parsed.mistakes)) {
        if (!m || typeof m !== 'object') continue;
        const prev = state.mistakes[k];
        if (!prev || String(m.updatedAt || '') >= String(prev.updatedAt || '')) {
          state.mistakes[k] = {
            ...(prev || {}),
            ...m,
            note: m.note || prev?.note || '',
            wrongCount: Math.max(prev?.wrongCount || 0, m.wrongCount || 1),
          };
        }
      }
    }

    // Merge bookmarks
    if (parsed.bookmarks && typeof parsed.bookmarks === 'object') {
      for (const [k, b] of Object.entries(parsed.bookmarks)) {
        if (!b || typeof b !== 'object') continue;
        if (!state.bookmarks[k]) {
          state.bookmarks[k] = b;
        }
      }
    }

    // Merge vocab by lowercase word
    if (Array.isArray(parsed.vocab)) {
      const byWord = new Map(state.vocab.map((v) => [v.word.toLowerCase(), v]));
      for (const v of parsed.vocab) {
        if (!v || typeof v.word !== 'string' || !v.word.trim()) continue;
        const key = v.word.toLowerCase();
        const prev = byWord.get(key);
        if (!prev) {
          byWord.set(key, v);
        } else if (String(v.updatedAt || '') > String(prev.updatedAt || '')) {
          byWord.set(key, { ...prev, ...v });
        }
      }
      state.vocab = Array.from(byWord.values()).sort((a, b) =>
        String(b.addedAt || '').localeCompare(String(a.addedAt || ''))
      );
    }

    // Merge drafts (keep newer updatedAt)
    if (parsed.drafts && typeof parsed.drafts === 'object') {
      for (const [k, d] of Object.entries(parsed.drafts)) {
        if (!d || typeof d !== 'object') continue;
        const prev = state.drafts[k];
        if (!prev || String(d.updatedAt || '') > String(prev.updatedAt || '')) {
          state.drafts[k] = d;
        }
      }
    }
  }

  saveState();
  return {
    ok: true,
    summary: {
      historyCount: state.history.length,
      mistakesCount: Object.keys(state.mistakes).length,
      bookmarksCount: Object.keys(state.bookmarks).length,
      vocabCount: state.vocab.length,
    },
  };
}

export function importBackupJson(jsonStr, options = {}) {
  let parsed;
  try {
    parsed = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
  } catch (err) {
    throw new Error(`JSON 解析失败：${err.message}`);
  }
  return mergeBackupData(parsed, options);
}

export function clearAllStudyData({ keepSettings = true } = {}) {
  const state = loadState();
  const fresh = createDefaultState();
  if (keepSettings) {
    fresh.theme = state.theme;
    fresh.fontSize = state.fontSize;
    fresh.settings = { ...state.settings };
  }
  return saveState(fresh);
}

export function inferQuestionType(num) {
  if (num >= 1 && num <= 25) return 'listening';
  if (num >= 26 && num <= 35) return 'cloze';
  if (num >= 36 && num <= 45) return 'matching';
  if (num >= 46 && num <= 55) return 'careful';
  return 'other';
}
