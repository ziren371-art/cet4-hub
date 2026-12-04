/**
 * Built-in CET-4 English-Chinese dictionary lookup & anti-spoiler word popover.
 * Supports PC click/selection and iPad tap-to-lookup, passage highlighting, and sentence capture.
 */

import { addVocab, loadState, updateVocab } from './store.js';

let _dictData = null;
let _dictPromise = null;
let _stylesInjected = false;

const IRREGULAR_MAP = {
  was: 'be', were: 'be', been: 'be', am: 'be', is: 'be', are: 'be',
  had: 'have', has: 'have', having: 'have',
  did: 'do', does: 'do', done: 'do',
  went: 'go', gone: 'go', goes: 'go',
  saw: 'see', seen: 'see',
  came: 'come', took: 'take', taken: 'take',
  gave: 'give', given: 'give',
  got: 'get', gotten: 'get',
  made: 'make', found: 'find', said: 'say', told: 'tell',
  thought: 'think', brought: 'bring', bought: 'buy', caught: 'catch',
  taught: 'teach', fought: 'fight', sought: 'seek',
  knew: 'know', known: 'know', grew: 'grow', grown: 'grow',
  threw: 'throw', thrown: 'throw', blew: 'blow', blown: 'blow',
  flew: 'fly', flown: 'fly', drew: 'draw', drawn: 'draw',
  began: 'begin', begun: 'begin', drank: 'drink', drunk: 'drink',
  sang: 'sing', sung: 'sing', swam: 'swim', swum: 'swim',
  ran: 'run', sat: 'sit', stood: 'stand', understood: 'understand',
  wrote: 'write', written: 'write', drove: 'drive', driven: 'drive',
  rode: 'ride', ridden: 'ride', rose: 'rise', risen: 'rise',
  spoke: 'speak', spoken: 'speak', broke: 'break', broken: 'break',
  chose: 'choose', chosen: 'choose', froze: 'freeze', frozen: 'freeze',
  stole: 'steal', stolen: 'steal', woke: 'wake', woken: 'wake',
  wore: 'wear', worn: 'wear', tore: 'tear', torn: 'tear',
  bore: 'bear', born: 'bear', borne: 'bear',
  fell: 'fall', fallen: 'fall', felt: 'feel', kept: 'keep',
  slept: 'sleep', swept: 'sweep', wept: 'weep', left: 'leave',
  met: 'meet', fed: 'feed', led: 'lead', bred: 'breed',
  held: 'hold', built: 'build', sent: 'send', spent: 'spend',
  lent: 'lend', bent: 'bend', meant: 'mean', dealt: 'deal',
  heard: 'hear', paid: 'pay', laid: 'lay', lost: 'lose',
  sold: 'sell', won: 'win', hung: 'hang', dug: 'dig',
  stuck: 'stick', struck: 'strike', swung: 'swing',
  ate: 'eat', eaten: 'eat', bit: 'bite', bitten: 'bite',
  hid: 'hide', hidden: 'hide', forgot: 'forget', forgotten: 'forget',
  forgave: 'forgive', forgiven: 'forgive', forbade: 'forbid', forbidden: 'forbid',
  shook: 'shake', shaken: 'shake', showed: 'show', shown: 'show',
  proved: 'prove', proven: 'prove',
  better: 'good', best: 'good', worse: 'bad', worst: 'bad',
  further: 'far', furthest: 'far', farther: 'far', farthest: 'far',
  children: 'child', men: 'man', women: 'woman', people: 'person',
  teeth: 'tooth', feet: 'foot', mice: 'mouse', geese: 'goose',
  criteria: 'criterion', phenomena: 'phenomenon', analyses: 'analysis',
  crises: 'crisis', theses: 'thesis', hypotheses: 'hypothesis',
};

export async function ensureDictLoaded() {
  if (_dictData) return _dictData;
  if (_dictPromise) return _dictPromise;

  _dictPromise = (async () => {
    try {
      const res = await fetch('./data/dict-cet4.json');
      if (!res.ok) {
        console.warn(`[dict] Dictionary unavailable (HTTP ${res.status}), falling back to empty dict.`);
        _dictData = {};
        return _dictData;
      }
      const json = await res.json();
      _dictData = json && typeof json === 'object' ? json : {};
    } catch (err) {
      console.warn('[dict] Failed to fetch ./data/dict-cet4.json:', err);
      _dictData = {};
    }
    return _dictData;
  })();

  return _dictPromise;
}

function formatEntry(rawWord, baseKey, entry) {
  if (!entry) return null;
  if (Array.isArray(entry)) {
    return {
      word: rawWord,
      base: baseKey,
      phonetic: entry[0] || '',
      meaning: entry[1] || '',
    };
  }
  if (typeof entry === 'object') {
    return {
      word: rawWord,
      base: baseKey,
      phonetic: entry.phonetic || '',
      meaning: entry.meaning || '',
    };
  }
  return {
    word: rawWord,
    base: baseKey,
    phonetic: '',
    meaning: String(entry),
  };
}

function generateStemCandidates(w) {
  const candidates = [];
  const push = (s) => {
    if (s && s.length >= 2 && s !== w && !candidates.includes(s)) candidates.push(s);
  };

  if (IRREGULAR_MAP[w]) push(IRREGULAR_MAP[w]);

  if (w.endsWith("'s") || w.endsWith("’s")) {
    push(w.slice(0, -2));
  }

  // Plural / 3rd person singular
  if (w.endsWith('ies') && w.length > 4) push(w.slice(0, -3) + 'y');
  if (w.endsWith('ves') && w.length > 4) {
    push(w.slice(0, -3) + 'f');
    push(w.slice(0, -3) + 'fe');
  }
  if (w.endsWith('es') && w.length > 3) {
    push(w.slice(0, -2));
    push(w.slice(0, -1));
  }
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) {
    push(w.slice(0, -1));
  }

  // Past tense / participle
  if (w.endsWith('ied') && w.length > 4) push(w.slice(0, -3) + 'y');
  if (w.endsWith('ed') && w.length > 3) {
    const stem = w.slice(0, -2);
    push(stem);
    push(stem + 'e');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }

  // Present participle / gerund
  if (w.endsWith('ying') && w.length > 5) push(w.slice(0, -4) + 'ie');
  if (w.endsWith('ing') && w.length > 4) {
    const stem = w.slice(0, -3);
    push(stem);
    push(stem + 'e');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }

  // Comparative / superlative
  if (w.endsWith('ier') && w.length > 4) push(w.slice(0, -3) + 'y');
  if (w.endsWith('er') && w.length > 3) {
    const stem = w.slice(0, -2);
    push(stem);
    push(stem + 'e');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }
  if (w.endsWith('iest') && w.length > 5) push(w.slice(0, -4) + 'y');
  if (w.endsWith('est') && w.length > 4) {
    const stem = w.slice(0, -3);
    push(stem);
    push(stem + 'e');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }

  // Adverbs
  if (w.endsWith('ily') && w.length > 4) push(w.slice(0, -3) + 'y');
  if (w.endsWith('ally') && w.length > 5) push(w.slice(0, -2));
  if (w.endsWith('ly') && w.length > 4) {
    const stem = w.slice(0, -2);
    push(stem);
    push(stem + 'le');
    push(stem + 'e');
  }

  return candidates;
}

export function lookupWord(rawWord) {
  if (!rawWord || typeof rawWord !== 'string') return null;
  const cleaned = rawWord.trim().replace(/^[^a-zA-Z]+|[^a-zA-Z'-]+$/g, '');
  if (!cleaned || cleaned.length < 2) return null;

  const dict = _dictData || {};
  const lower = cleaned.toLowerCase();

  if (Object.prototype.hasOwnProperty.call(dict, lower)) {
    return formatEntry(cleaned, lower, dict[lower]);
  }

  const candidates = generateStemCandidates(lower);
  for (const cand of candidates) {
    if (Object.prototype.hasOwnProperty.call(dict, cand)) {
      return formatEntry(cleaned, cand, dict[cand]);
    }
  }

  return null;
}

// ~280 elementary high-frequency stop-words excluded from "本题核心生词条"
const ELEMENTARY_STOP_WORDS = new Set([
  'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i', 'it', 'for', 'not', 'on', 'with',
  'he', 'as', 'you', 'do', 'at', 'this', 'but', 'his', 'by', 'from', 'they', 'we', 'say', 'her',
  'she', 'or', 'an', 'will', 'my', 'one', 'all', 'would', 'there', 'their', 'what', 'so', 'up',
  'out', 'if', 'about', 'who', 'get', 'which', 'go', 'me', 'when', 'make', 'can', 'like', 'time',
  'no', 'just', 'him', 'know', 'take', 'people', 'into', 'year', 'your', 'good', 'some', 'could',
  'them', 'see', 'other', 'than', 'then', 'now', 'look', 'only', 'come', 'its', 'over', 'think',
  'also', 'back', 'after', 'use', 'two', 'how', 'our', 'work', 'first', 'well', 'way', 'even',
  'new', 'want', 'because', 'any', 'these', 'give', 'day', 'most', 'us', 'is', 'are', 'was', 'were',
  'been', 'being', 'has', 'had', 'does', 'did', 'done', 'doing', 'am', 'may', 'might', 'must',
  'shall', 'should', 'need', 'very', 'much', 'many', 'more', 'less', 'few', 'little', 'big', 'small',
  'long', 'short', 'high', 'low', 'old', 'young', 'great', 'bad', 'best', 'better', 'worse', 'worst',
  'right', 'left', 'same', 'different', 'own', 'such', 'each', 'every', 'both', 'either', 'neither',
  'another', 'while', 'where', 'why', 'whose', 'whom', 'here', 'still', 'too', 'yet', 'again',
  'ever', 'never', 'always', 'often', 'sometimes', 'already', 'soon', 'today', 'tomorrow', 'yesterday',
  'week', 'month', 'hour', 'minute', 'second', 'morning', 'afternoon', 'evening', 'night',
  'man', 'woman', 'child', 'boy', 'girl', 'friend', 'family', 'father', 'mother', 'parent', 'son',
  'daughter', 'brother', 'sister', 'husband', 'wife', 'student', 'teacher', 'school', 'class',
  'home', 'house', 'room', 'place', 'city', 'town', 'country', 'world', 'life', 'thing', 'part',
  'hand', 'head', 'eye', 'face', 'body', 'word', 'name', 'number', 'book', 'story', 'letter',
  'question', 'answer', 'problem', 'idea', 'fact', 'reason', 'point', 'kind', 'type', 'sort',
  'lot', 'bit', 'half', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'hundred',
  'thousand', 'million', 'third', 'last', 'next', 'before', 'during', 'since', 'until', 'without',
  'within', 'between', 'among', 'through', 'across', 'around', 'behind', 'below', 'above', 'under',
  'near', 'against', 'along', 'toward', 'towards', 'upon', 'off', 'down', 'away', 'far', 'close',
  'tell', 'ask', 'seem', 'feel', 'try', 'leave', 'call', 'keep', 'let', 'begin', 'help', 'talk',
  'turn', 'start', 'show', 'hear', 'play', 'run', 'move', 'live', 'believe', 'hold', 'bring',
  'happen', 'write', 'provide', 'sit', 'stand', 'lose', 'pay', 'meet', 'include', 'continue', 'set',
  'learn', 'change', 'lead', 'understand', 'watch', 'follow', 'stop', 'create', 'speak', 'read',
  'allow', 'add', 'spend', 'grow', 'open', 'walk', 'win', 'offer', 'remember', 'love', 'consider',
  'appear', 'buy', 'wait', 'serve', 'die', 'send', 'expect', 'build', 'stay', 'fall', 'cut', 'reach',
  'kill', 'remain', 'put', 'mean', 'become', 'find', 'study', 'food', 'water', 'money', 'car', 'job',
  'really', 'actually', 'maybe', 'perhaps', 'almost', 'enough', 'quite', 'rather', 'hardly',
  'however', 'therefore', 'though', 'although', 'unless', 'whether', 'whereas', 'nothing', 'something',
  'anything', 'everything', 'someone', 'anyone', 'everyone', 'nobody', 'myself', 'yourself', 'himself',
  'herself', 'itself', 'ourselves', 'themselves', 'passage', 'paragraph', 'author', 'speaker',
  'according', 'following', 'true', 'false', 'correct', 'wrong', 'likely', 'possible', 'important',
  'sure', 'easy', 'hard', 'free', 'full', 'ready', 'able', 'real', 'main', 'common', 'public',
  'human', 'local', 'social', 'national', 'general', 'special', 'certain', 'clear', 'simple',
]);

/**
 * Extracts up to `limit` core CET-4 vocabulary words from English text (100% offline).
 * Filters out elementary stop-words, lemmatizes & deduplicates via dict-cet4.json.
 */
export function extractKeyWords(text, limit = 5) {
  if (!text || typeof text !== 'string') return [];
  const dict = _dictData || {};
  if (Object.keys(dict).length === 0) return [];

  const tokens = text.match(/[A-Za-z][A-Za-z'-]{2,}/g) || [];
  const seen = new Set();
  const candidates = [];

  for (let i = 0; i < tokens.length; i++) {
    const raw = tokens[i].replace(/^['-]+|['-]+$/g, '');
    if (raw.length < 4) continue;
    // Skip ALL-CAPS acronyms (e.g. NASA, BBC)
    if (raw === raw.toUpperCase() && raw.length <= 5) continue;

    const lower = raw.toLowerCase();
    if (ELEMENTARY_STOP_WORDS.has(lower)) continue;

    const hit = lookupWord(raw);
    if (!hit || !hit.meaning) continue;
    const base = (hit.base || lower).toLowerCase();
    if (base.length < 4 || ELEMENTARY_STOP_WORDS.has(base)) continue;
    if (seen.has(base)) continue;
    seen.add(base);

    // Prefer longer academic / CET-4 core words while preserving natural order bias
    const score = Math.min(12, base.length) * 2 - i * 0.04;
    candidates.push({
      word: hit.base || raw.toLowerCase(),
      surface: raw,
      base,
      phonetic: hit.phonetic || '',
      meaning: hit.meaning || '',
      _score: score,
    });
  }

  candidates.sort((a, b) => b._score - a._score);
  return candidates.slice(0, Math.max(1, limit)).map(({ word, base, phonetic, meaning }) => ({
    word,
    base,
    phonetic,
    meaning,
  }));
}

// ---------- Popover Styles (Self-contained fallback using CSS custom properties) ----------

function ensurePopoverStyles() {
  if (_stylesInjected || typeof document === 'undefined') return;
  _stylesInjected = true;
  const style = document.createElement('style');
  style.id = 'cet4-dict-popover-styles';
  style.textContent = `
    .cet-highlight {
      background: var(--highlight-bg, rgba(250, 204, 21, 0.42));
      color: inherit;
      border-radius: 3px;
      padding: 0 2px;
      cursor: pointer;
      transition: filter 0.15s ease;
    }
    .cet-highlight:hover {
      filter: brightness(0.94);
    }
    .cet-word-popover {
      position: fixed;
      z-index: var(--z-popover, 60);
      width: min(320px, calc(100vw - 24px));
      background: var(--bg-surface, #ffffff);
      color: var(--text-primary, #172030);
      border: 1px solid var(--border-default, #d5dce6);
      border-radius: var(--radius-md, 12px);
      box-shadow: var(--shadow-lg, 0 18px 44px rgba(15, 23, 42, 0.16));
      padding: 13px 15px;
      font-size: 14px;
      line-height: 1.5;
      animation: cetPopIn 0.14s ease-out;
    }
    @keyframes cetPopIn {
      from { opacity: 0; transform: translateY(4px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .cet-pop-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .cet-pop-word {
      font-weight: 700;
      font-size: 16px;
      letter-spacing: 0.01em;
    }
    .cet-pop-phonetic {
      font-size: 12px;
      color: var(--text-muted, #768499);
      margin-left: 6px;
      font-family: var(--font-mono, monospace);
    }
    .cet-pop-close {
      background: transparent;
      border: none;
      color: var(--text-muted, #768499);
      cursor: pointer;
      min-width: 34px;
      min-height: 34px;
      border-radius: 6px;
      font-size: 16px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .cet-pop-close:hover {
      background: var(--bg-surface-3, #eef2f6);
    }
    .cet-pop-strict-note {
      font-size: 12px;
      color: var(--warning, #b45309);
      background: var(--warning-soft, #fef5e7);
      border: 1px solid var(--warning-border, #f5d29c);
      border-radius: 8px;
      padding: 6px 8px;
      margin-bottom: 10px;
    }
    .cet-pop-meaning-input {
      width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--border-default, #d5dce6);
      background: var(--bg-surface-2, #f8fafc);
      color: var(--text-primary, inherit);
      border-radius: 8px;
      padding: 7px 10px;
      font-size: 13px;
      margin-bottom: 10px;
      font-family: inherit;
    }
    .cet-pop-actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    .cet-pop-btn {
      flex: 1 1 auto;
      min-height: 40px;
      padding: 6px 10px;
      border-radius: 8px;
      border: 1px solid var(--border-default, #d5dce6);
      background: var(--bg-surface-2, #f8fafc);
      color: var(--text-primary, inherit);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .cet-pop-btn-primary {
      background: var(--accent, #2453c4);
      color: var(--text-inverse, #ffffff);
      border-color: var(--accent, #2453c4);
    }
    .cet-pop-btn:hover {
      filter: brightness(0.96);
    }
  `;
  document.head.appendChild(style);
}

// ---------- Range & Sentence Extraction Helpers ----------

function getCaretRangeFromPoint(x, y) {
  if (typeof document.caretRangeFromPoint === 'function') {
    return document.caretRangeFromPoint(x, y);
  }
  if (typeof document.caretPositionFromPoint === 'function') {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos && pos.offsetNode) {
      const r = document.createRange();
      r.setStart(pos.offsetNode, pos.offset);
      r.setEnd(pos.offsetNode, pos.offset);
      return r;
    }
  }
  return null;
}

function getWordRangeAtPoint(x, y, containerEl) {
  const caret = getCaretRangeFromPoint(x, y);
  if (!caret || !caret.startContainer) return null;
  const node = caret.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) return null;
  if (!containerEl.contains(node)) return null;

  const text = node.textContent || '';
  let start = caret.startOffset;
  let end = caret.startOffset;
  const isWordChar = (ch) => /[A-Za-z'-]/.test(ch);

  if (start > 0 && !isWordChar(text[start] || '') && isWordChar(text[start - 1])) {
    start -= 1;
    end = start;
  }
  if (!isWordChar(text[start] || '')) return null;

  while (start > 0 && isWordChar(text[start - 1])) start--;
  while (end < text.length && isWordChar(text[end])) end++;

  const word = text.slice(start, end).replace(/^['-]+|['-]+$/g, '');
  if (!word || !/[A-Za-z]{2,}/.test(word)) return null;

  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  return { word, range, node };
}

function extractEnclosingSentence(range, containerEl) {
  try {
    let block = range.startContainer.nodeType === Node.TEXT_NODE
      ? range.startContainer.parentElement
      : range.startContainer;
    while (block && block !== containerEl && !/^(P|LI|DIV|TD|BLOCKQUOTE|ARTICLE|SECTION)$/i.test(block.tagName)) {
      block = block.parentElement;
    }
    if (!block) return '';
    // Clone block and strip non-prose badges/numbers so they never glue onto the first word
    const clone = block.cloneNode(true);
    clone
      .querySelectorAll(
        '.para-num, .para-label, .para-label-pill, .transcript-speaker, .timestamp-btn, .badge, .cloze-num, .q-num, [data-no-dict]'
      )
      .forEach((el) => el.remove());

    const fullText = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    if (!fullText) return '';
    const selected = range.toString().trim();
    if (!selected) return fullText.slice(0, 220);

    const sentences = fullText.split(/(?<=[.!?。！？])\s+/);
    const lowerSel = selected.toLowerCase();
    const hit = sentences.find((s) => s.toLowerCase().includes(lowerSel));
    return (hit || fullText).trim().slice(0, 320);
  } catch {
    return '';
  }
}

function wrapRangeHighlight(range) {
  try {
    if (!range || range.collapsed) return null;
    const mark = document.createElement('mark');
    mark.className = 'cet-highlight';
    mark.title = '点击取消高亮';
    try {
      range.surroundContents(mark);
    } catch {
      const fragment = range.extractContents();
      mark.appendChild(fragment);
      range.insertNode(mark);
    }
    return mark;
  } catch {
    return null;
  }
}

function unwrapHighlightElement(markEl) {
  const parent = markEl.parentNode;
  if (!parent) return;
  while (markEl.firstChild) {
    parent.insertBefore(markEl.firstChild, markEl);
  }
  parent.removeChild(markEl);
  parent.normalize();
}

// Singleton active popover so only one is visible at a time
let _activePopover = null;

function closeActivePopover() {
  if (_activePopover) {
    _activePopover.remove();
    _activePopover = null;
  }
}

function positionPopover(popEl, rect) {
  const margin = 10;
  const popRect = popEl.getBoundingClientRect();
  let top = rect.bottom + 8;
  if (top + popRect.height > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - popRect.height - 8);
  }
  let left = rect.left + rect.width / 2 - popRect.width / 2;
  left = Math.max(margin, Math.min(left, window.innerWidth - popRect.width - margin));
  popEl.style.top = `${Math.round(top)}px`;
  popEl.style.left = `${Math.round(left)}px`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function attachWordPopover(
  containerEl,
  { mode = 'open', paperId = '', paperTitle = '', onHighlight } = {}
) {
  if (!containerEl) return () => {};
  ensurePopoverStyles();
  // Warm up dictionary in background
  ensureDictLoaded();

  const shouldIgnoreTarget = (target) => {
    if (!target || !(target instanceof Element)) return true;
    return Boolean(
      target.closest(
        'button, input, textarea, select, option, a, label, .cet-word-popover, .audio-bar, [data-no-dict]'
      )
    );
  };

  const openPopoverFor = async ({ word, range, rect, sentence }) => {
    closeActivePopover();
    await ensureDictLoaded();
    const entry = lookupWord(word);
    const state = loadState();
    const existingVocab = state.vocab.find(
      (v) => v.word.toLowerCase() === (entry?.base || word).toLowerCase() || v.word.toLowerCase() === word.toLowerCase()
    );

    const pop = document.createElement('div');
    pop.className = 'word-popover cet-word-popover';
    pop.setAttribute('role', 'dialog');

    const isStrict = mode === 'strict';
    const displayWord = entry?.word || word;
    const baseTag =
      !isStrict && entry?.base && entry.base !== word.toLowerCase()
        ? `<span class="cet-pop-phonetic">原型: ${escapeHtml(entry.base)}</span>`
        : '';

    if (isStrict) {
      pop.innerHTML = `
        <div class="cet-pop-header">
          <div><span class="cet-pop-word">${escapeHtml(displayWord)}</span></div>
          <button type="button" class="cet-pop-close" aria-label="关闭">×</button>
        </div>
        <div class="cet-pop-strict-note">🔒 仿真模考防剧透模式：已隐藏词典释义，可先高亮或收进生词本，交卷后查看。</div>
        <div class="cet-pop-actions">
          <button type="button" class="cet-pop-btn" data-act="highlight">🖍 高亮</button>
          <button type="button" class="cet-pop-btn cet-pop-btn-primary" data-act="vocab">
            ${existingVocab ? '✓ 已收生词本' : '⭐ 先收生词(交卷看释义)'}
          </button>
        </div>
      `;
    } else {
      const initialMeaning = existingVocab?.meaning || entry?.meaning || '';
      const phonetic = existingVocab?.phonetic || entry?.phonetic || '';
      pop.innerHTML = `
        <div class="cet-pop-header">
          <div>
            <span class="cet-pop-word">${escapeHtml(displayWord)}</span>
            ${phonetic ? `<span class="cet-pop-phonetic">${escapeHtml(phonetic)}</span>` : ''}
            ${baseTag}
          </div>
          <button type="button" class="cet-pop-close" aria-label="关闭">×</button>
        </div>
        <input
          type="text"
          class="cet-pop-meaning-input"
          value="${escapeHtml(initialMeaning)}"
          placeholder="${initialMeaning ? '' : '未命中内置词典，可手动输入释义保存...'}"
        />
        <div class="cet-pop-actions">
          <button type="button" class="cet-pop-btn" data-act="highlight">🖍 高亮</button>
          <button type="button" class="cet-pop-btn cet-pop-btn-primary" data-act="vocab">
            ${existingVocab ? '✓ 更新生词本' : '⭐ 加入生词本'}
          </button>
        </div>
      `;
    }

    document.body.appendChild(pop);
    _activePopover = pop;
    positionPopover(pop, rect);

    pop.querySelector('.cet-pop-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeActivePopover();
    });

    pop.querySelector('[data-act="highlight"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const mark = wrapRangeHighlight(range);
      if (mark && typeof onHighlight === 'function') {
        onHighlight('add', word, mark);
      }
      window.getSelection?.()?.removeAllRanges?.();
      closeActivePopover();
    });

    pop.querySelector('[data-act="vocab"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = e.currentTarget;
      const inputEl = pop.querySelector('.cet-pop-meaning-input');
      const customMeaning = inputEl ? inputEl.value.trim() : (entry?.meaning || '');

      if (existingVocab) {
        updateVocab(existingVocab.word, {
          meaning: customMeaning || existingVocab.meaning,
          phonetic: entry?.phonetic || existingVocab.phonetic,
          sentence: existingVocab.sentence || sentence,
        });
      } else {
        addVocab({
          word: displayWord,
          base: entry?.base || displayWord.toLowerCase(),
          phonetic: entry?.phonetic || '',
          meaning: customMeaning || entry?.meaning || '',
          sentence,
          paperId,
          paperTitle,
          pendingReveal: isStrict,
        });
      }
      btn.textContent = '✓ 已保存到生词本';
      setTimeout(() => closeActivePopover(), 450);
    });
  };

  let _lastTriggeredAt = 0;

  const handleInteraction = (evt) => {
    if (shouldIgnoreTarget(evt.target)) return;

    // Click on existing highlight -> remove highlight directly
    const existingMark = evt.target.closest?.('mark.cet-highlight');
    const sel = window.getSelection?.();
    const selText = sel && !sel.isCollapsed ? sel.toString().trim() : '';

    if (existingMark && !selText) {
      const text = existingMark.textContent || '';
      unwrapHighlightElement(existingMark);
      closeActivePopover();
      if (typeof onHighlight === 'function') {
        onHighlight('remove', text);
      }
      return;
    }

    // Prevent duplicate firing between pointerup and click on touch/mouse
    const now = Date.now();
    if (now - _lastTriggeredAt < 180) return;

    // 1. Check drag selection first (works on PC and iPad selection handles)
    if (selText && /[A-Za-z]{2,}/.test(selText) && selText.length <= 48 && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0).cloneRange();
      if (containerEl.contains(range.commonAncestorContainer)) {
        const rect = range.getBoundingClientRect();
        if (rect.width > 0 || rect.height > 0) {
          _lastTriggeredAt = now;
          const sentence = extractEnclosingSentence(range, containerEl);
          openPopoverFor({ word: selText, range, rect, sentence });
          return;
        }
      }
    }

    // 2. Single click / iPad tap on an English word
    const clientX = evt.clientX ?? evt.changedTouches?.[0]?.clientX;
    const clientY = evt.clientY ?? evt.changedTouches?.[0]?.clientY;
    if (typeof clientX !== 'number' || typeof clientY !== 'number') return;

    const hit = getWordRangeAtPoint(clientX, clientY, containerEl);
    if (!hit) {
      closeActivePopover();
      return;
    }
    const rect = hit.range.getBoundingClientRect();
    _lastTriggeredAt = now;
    const sentence = extractEnclosingSentence(hit.range, containerEl);
    openPopoverFor({ word: hit.word, range: hit.range, rect, sentence });
  };

  const onDocPointerDown = (e) => {
    if (_activePopover && !_activePopover.contains(e.target) && !containerEl.contains(e.target)) {
      closeActivePopover();
    }
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') closeActivePopover();
  };

  containerEl.addEventListener('mouseup', handleInteraction);
  containerEl.addEventListener('click', handleInteraction);
  document.addEventListener('pointerdown', onDocPointerDown);
  document.addEventListener('keydown', onKeyDown);

  return () => {
    containerEl.removeEventListener('mouseup', handleInteraction);
    containerEl.removeEventListener('click', handleInteraction);
    document.removeEventListener('pointerdown', onDocPointerDown);
    document.removeEventListener('keydown', onKeyDown);
    closeActivePopover();
  };
}
