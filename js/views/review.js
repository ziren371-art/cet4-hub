/**
 * Review & Score Breakdown View + Reusable Beginner-Friendly Analysis Renderer (js/views/review.js)
 * Features:
 * - Exports `renderFriendlyAnalysis(containerEl, questionData, opts)` for Review, Exam Section Practice, and Mistakes
 * - Structured 4-block beginner-friendly analysis (conclusion, locate, Cloze plain-Chinese grammar tip,
 *   paraphrase pills, distractor error-type tags, offline core vocab chips + 1-click add-to-vocab, AI plain tutor)
 * - Unified top bilingual toggle (`.bilingual-toggle`) across Listening, Cloze, Matching, and Careful Reading
 * - 710-scale score breakdown + visual 425 pass line bar, Listening review audio player, 5-tier live self-grading & AI grading
 */

import {
  addVocab,
  getAttemptById,
  isBookmarked,
  loadState,
  toggleBookmark,
  updateAttempt,
} from '../store.js';
import {
  CET4_WEIGHTS,
  SUBJECTIVE_TIERS,
  scoreAttempt,
} from '../scoring.js';
import { createAudioPlayer, formatTime } from '../audio-player.js';
import { attachWordPopover, extractKeyWords } from '../dict.js';
import { explainQuestionSimply, gradeSubjective } from '../ai-grader.js';

let _reviewStylesInjected = false;

function injectReviewStyles() {
  if (_reviewStylesInjected || typeof document === 'undefined') return;
  _reviewStylesInjected = true;
  const style = document.createElement('style');
  style.id = 'cet4-review-styles';
  style.textContent = `
    .review-score-hero {
      background: linear-gradient(135deg, var(--bg-surface) 0%, var(--accent-soft) 100%);
      border: 1px solid var(--accent-border);
    }
    .review-score-big {
      font-size: 2.8rem;
      font-weight: 800;
      font-family: var(--font-mono);
      line-height: 1.05;
      letter-spacing: -0.03em;
    }
    .review-pass-track {
      margin: 14px 0 8px;
      position: relative;
      padding-top: 22px;
    }
    .review-pass-label {
      position: absolute;
      top: 0;
      transform: translateX(-50%);
      font-size: 0.75rem;
      font-weight: 700;
      color: var(--success);
      white-space: nowrap;
    }
    .review-sticky-audio {
      position: sticky;
      top: calc(var(--header-h, 60px) + 8px);
      z-index: 15;
      margin-bottom: 16px;
    }
    .tier-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 8px;
    }
    @media (max-width: 899px) {
      .tier-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    .tier-btn {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 3px;
      padding: 10px 12px;
      min-height: 62px;
      border-radius: var(--radius-sm);
      border: 1.5px solid var(--border-default);
      background: var(--bg-surface);
      color: var(--text-primary);
      text-align: left;
      transition: all var(--transition-fast);
    }
    .tier-btn:hover {
      border-color: var(--accent);
      background: var(--accent-soft);
    }
    .tier-btn.selected {
      border-color: var(--accent);
      background: var(--accent-soft);
      box-shadow: 0 0 0 2px var(--accent-soft);
    }
    .tier-btn-pts {
      font-family: var(--font-mono);
      font-weight: 700;
      font-size: 0.92rem;
      color: var(--accent);
    }
    .tier-btn-label {
      font-size: 0.8rem;
      font-weight: 600;
    }
    .ai-grade-panel {
      margin-top: 14px;
      padding: 16px;
      border-radius: var(--radius-md);
      background: var(--bg-surface-2);
      border: 1px solid var(--accent-border);
    }
    .timestamp-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      min-height: 28px;
      border-radius: var(--radius-pill);
      border: 1px solid var(--accent-border);
      background: var(--accent-soft);
      color: var(--accent);
      font-family: var(--font-mono);
      font-size: 0.76rem;
      font-weight: 600;
      margin-right: 6px;
    }
    .timestamp-btn:hover {
      background: var(--accent);
      color: var(--text-inverse);
    }
    .word-bank-review-chip {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 8px 10px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border-subtle);
      background: var(--bg-surface-2);
      font-size: 0.86rem;
    }
    .subjective-box {
      padding: 14px 16px;
      border-radius: var(--radius-md);
      background: var(--bg-paper);
      border: 1px solid var(--border-subtle);
      white-space: pre-wrap;
      line-height: 1.75;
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

function countEnglishWords(text) {
  const words = String(text || '').trim().match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g);
  return words ? words.length : 0;
}

function getUserAns(answers, num) {
  if (!answers) return '';
  return String(answers[num] ?? answers[String(num)] ?? '').trim().toUpperCase();
}

function formatDateTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

/* ==========================================================================
   Beginner-Friendly Analysis ("保姆级解析") Parser & Reusable Renderer
   ========================================================================== */

const GRAMMAR_JARGON_REPLACEMENTS = [
  [/宾语补足语/g, '动词后面的补充说明（宾补）'],
  [/后置定语/g, '放在名词后面的修饰说明'],
  [/不定式符号/g, 'to（后面必须跟动词原形）'],
  [/主系表结构/g, '「主语 + is/are/feel + 形容词/名词」句型'],
  [/现在分词作定语/g, '动词-ing（表示“正在/令人…”）修饰名词'],
  [/过去分词作定语/g, '动词-ed（表示“被…/感到…”）修饰名词'],
  [/现在分词/g, '动词-ing（主动/进行）'],
  [/过去分词/g, '动词-ed（被动/完成）'],
  [/动名词/g, '动词-ing（当名词用）'],
  [/系动词/g, '连系动词（如 be/feel/become，后常接形容词）'],
  [/限定词/g, '名词前的限定词（如 a/the/this/their）'],
  [/定语从句/g, '修饰前面名词的从句'],
  [/状语从句/g, '说明时间/原因/条件的从句'],
  [/谓语动词/g, '句子核心动作（谓语动词）'],
  [/及物动词/g, '直接接宾语的动词'],
  [/不及物动词/g, '需加介词才能接宾语的动词'],
  [/形容词性物主代词/g, '物主代词（如 my/their/its，后面接名词）'],
];

const DISTRACTOR_TAG_CLASS_MAP = {
  '原文未提': 'fa-tag-unmentioned',
  '与原文相反': 'fa-tag-opposite',
  '偷换概念': 'fa-tag-distortion',
  '片面/答非所问': 'fa-tag-partial',
  '干扰项': 'fa-tag-other',
};

function humanizeGrammarTerms(text) {
  let out = String(text || '').trim();
  if (!out) return '';
  for (const [pattern, replacement] of GRAMMAR_JARGON_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function classifyDistractorTag(reasonText, explicitTag) {
  const valid = ['原文未提', '与原文相反', '偷换概念', '片面/答非所问', '干扰项'];
  if (explicitTag && valid.includes(explicitTag)) return explicitTag;
  const t = String(reasonText || '');
  if (/未提|没有提到|并未|无中生有|未涉及/.test(t)) return '原文未提';
  if (/相反|相悖|矛盾|并非|否定|正好反|反义/.test(t)) return '与原文相反';
  if (/偷换|张冠李戴|混淆|曲解|替换|并非指|移花接木/.test(t)) return '偷换概念';
  if (/片面|以偏概全|答非所问|过度|绝对|局部|无关|太绝对/.test(t)) return '片面/答非所问';
  return '干扰项';
}

function splitFallbackRawAnalysis(rawText, q) {
  const raw = String(rawText || '').trim();
  const result = {
    conclusion: '',
    locate: '',
    stemZh: '',
    paraphrases: [],
    grammarTip: '',
    distractors: [],
  };

  if (!raw) {
    if (q.evidenceQuote) result.locate = q.evidenceQuote;
    if (q.wordInfo?.word) {
      result.conclusion = `选 ${q.answer}（${q.wordInfo.word}${q.wordInfo.meaning ? `：${q.wordInfo.meaning}` : ''}）。`;
    }
    return result;
  }

  // Extract stemZh if present
  const stemZhMatch = raw.match(/(?:题干译文|题干句意|题目大意)[:：]\s*([^。\n]+[。？?]?)/);
  if (stemZhMatch) {
    result.stemZh = stemZhMatch[1].trim();
  }

  // Extract locate block
  const locateMatch = raw.match(
    /(?:定位|原文定位|线索句|根据原文|由原文(?:可知|提到)?|听前预测|对应段落)[:：]?\s*([\s\S]*?)(?=(?:【?(?:解析|详解|同义转述|同义替换|干扰项|排除|语义判断|语法分析|故选|因此选)|$))/
  );
  if (locateMatch && locateMatch[1]?.trim().length >= 8) {
    result.locate = locateMatch[1].trim().replace(/^[，,：:\s]+/, '');
  } else if (q.evidenceQuote) {
    result.locate = q.evidenceQuote;
  }

  // Extract Cloze grammar tip
  const isCloze = q.type === 'cloze' || (Number(q.num) >= 26 && Number(q.num) <= 35);
  const grammarMatch = raw.match(
    /(?:语法分析|词性判断|语法判断|词性)[:：]?\s*([\s\S]*?)(?=(?:【?(?:语义判断|语义分析|解析|详解|故选|因此选|干扰)|$))/
  );
  if (grammarMatch && grammarMatch[1]?.trim()) {
    result.grammarTip = humanizeGrammarTerms(grammarMatch[1].trim());
  } else if (isCloze) {
    const posHint = q.wordInfo?.pos
      ? `先看词性：空格处需要填 ${q.wordInfo.pos}（${q.wordInfo.word}${q.wordInfo.meaning ? ` = ${q.wordInfo.meaning}` : ''}）。`
      : '';
    const firstSentence = raw.split(/[。！？]/)[0] || '';
    const humanized = humanizeGrammarTerms(firstSentence);
    result.grammarTip = [posHint, humanized].filter(Boolean).join(' ');
  }

  // Extract paraphrases from patterns like "原文 xxx 对应/同义替换为 yyy"
  const paraRegex = /[“"']([A-Za-z][^”"']{1,40})[”"']\s*(?:↔|<->|对应|同义转述为|同义替换为|即|替换为)\s*[“"']([A-Za-z][^”"']{1,40})[”"']/g;
  let pm;
  while ((pm = paraRegex.exec(raw)) !== null && result.paraphrases.length < 4) {
    result.paraphrases.push({ source: pm[1].trim(), target: pm[2].trim(), note: '' });
  }

  // Extract distractors like "A项...", "选项B...", "B. ..."
  const rightAns = String(q.answer || '').trim().toUpperCase();
  const distractorRegex = /(?:^|[。；;\n])\s*(?:选项\s*)?([A-D])\s*(?:项|选项|[\.、:：])\s*([^。；;\n]{4,140})/g;
  let dm;
  const seenOpt = new Set();
  while ((dm = distractorRegex.exec(raw)) !== null) {
    const opt = dm[1].toUpperCase();
    if (opt === rightAns || seenOpt.has(opt)) continue;
    seenOpt.add(opt);
    const reason = dm[2].trim().replace(/[，,；;]$/, '');
    result.distractors.push({
      option: opt,
      tag: classifyDistractorTag(reason),
      reason,
    });
  }

  // Extract clean conclusion
  const parseMatch = raw.match(/(?:解析|详解|语义判断|综合判断|结论)[:：]\s*([\s\S]+)/);
  let mainText = parseMatch ? parseMatch[1].trim() : raw;
  // Strip trailing distractor list from conclusion if we already extracted them cleanly
  if (result.distractors.length > 0) {
    const cutIdx = mainText.search(/(?:干扰项(?:排除)?|其他选项|其余选项|逐项排除)[:：]?/);
    if (cutIdx > 15) {
      mainText = mainText.slice(0, cutIdx).trim();
    }
  }
  result.conclusion = humanizeGrammarTerms(mainText);
  return result;
}

function normalizeStructuredAnalysis(q) {
  const s = q.analysisStructured && typeof q.analysisStructured === 'object' ? q.analysisStructured : null;
  const fallback = splitFallbackRawAnalysis(q.analysis, q);

  if (!s) return fallback;

  const distractors = Array.isArray(s.distractors)
    ? s.distractors
        .filter((d) => d && (d.option || d.reason))
        .map((d) => ({
          option: String(d.option || '').trim().toUpperCase(),
          tag: classifyDistractorTag(d.reason, d.tag),
          reason: humanizeGrammarTerms(d.reason || ''),
        }))
    : fallback.distractors;

  const paraphrases = Array.isArray(s.paraphrases)
    ? s.paraphrases
        .filter((p) => p && (p.source || p.target))
        .map((p) => ({
          source: String(p.source || '').trim(),
          target: String(p.target || '').trim(),
          note: String(p.note || '').trim(),
        }))
    : fallback.paraphrases;

  return {
    conclusion: humanizeGrammarTerms(s.conclusion || fallback.conclusion || q.analysis || ''),
    locate: String(s.locate || fallback.locate || q.evidenceQuote || '').trim(),
    stemZh: String(s.stemZh || fallback.stemZh || '').trim(),
    paraphrases,
    grammarTip: humanizeGrammarTerms(s.grammarTip || fallback.grammarTip || ''),
    distractors,
  };
}

function buildVocabSourceText(q) {
  const parts = [];
  if (q.wordInfo?.word) parts.push(q.wordInfo.word);
  if (q.stem) parts.push(q.stem);
  if (q.options && typeof q.options === 'object') {
    const rightAns = String(q.answer || '').toUpperCase();
    if (q.options[rightAns]) parts.push(q.options[rightAns]);
    for (const [k, v] of Object.entries(q.options)) {
      if (k.toUpperCase() !== rightAns && parts.length < 6) parts.push(v);
    }
  }
  if (q.evidenceText) parts.push(q.evidenceText);
  if (q.evidenceQuote) parts.push(q.evidenceQuote);
  return parts.join(' ');
}

function buildVocabSavedSet() {
  const st = loadState();
  return new Set((st.vocab || []).map((v) => String(v.word || '').toLowerCase()));
}

function renderAiTutorDataHtml(data, cached = false) {
  if (!data) return '';
  return `
    <div class="ai-tutor-body" data-no-dict="1">
      <div class="row-between" style="margin-bottom:8px;">
        <strong>🤖 AI 大白话精讲</strong>
        ${cached ? '<span class="tag">已缓存</span>' : '<span class="badge badge-primary">实时生成</span>'}
      </div>
      ${
        data.plainSummary
          ? `<div style="margin-bottom:10px;"><strong>一句话听懂：</strong>${escapeHtml(data.plainSummary)}</div>`
          : ''
      }
      ${
        data.sentenceBreakdown
          ? `<div style="margin-bottom:10px;"><strong>长难句主干拆解：</strong><div style="margin-top:4px; white-space:pre-wrap;">${escapeHtml(data.sentenceBreakdown)}</div></div>`
          : ''
      }
      ${
        Array.isArray(data.optionsZh) && data.optionsZh.length
          ? `
            <div style="margin-bottom:10px;">
              <strong>选项逐项翻译与排坑：</strong>
              <div class="fa-distractor-list" style="margin-top:6px;">
                ${data.optionsZh
                  .map(
                    (o) => `
                      <div class="fa-distractor-item">
                        <span class="fa-distractor-opt">${escapeHtml(o.letter)}</span>
                        <span class="fa-distractor-reason"><strong>${escapeHtml(o.zh)}</strong>${o.verdict ? ` — ${escapeHtml(o.verdict)}` : ''}</span>
                      </div>
                    `
                  )
                  .join('')}
              </div>
            </div>
          `
          : ''
      }
      ${
        data.trapTip
          ? `<div class="fa-grammar-tip" style="margin-top:6px;">💡 <strong>避坑口诀：</strong>${escapeHtml(data.trapTip)}</div>`
          : ''
      }
    </div>
  `;
}

/**
 * Reusable beginner-friendly explanation renderer.
 * Supports both:
 *   renderFriendlyAnalysis(containerEl, questionData, opts)  (contract #28)
 *   renderFriendlyAnalysis(containerEl, { q, ...opts })      (convenience fallback)
 */
export function renderFriendlyAnalysis(containerEl, questionData = {}, opts = {}) {
  if (!containerEl) return null;

  // Normalize 2-arg vs 3-arg calling convention
  const qRaw = questionData?.q ? questionData.q : questionData || {};
  const mergedOpts = questionData?.q ? { ...questionData, ...opts } : opts || {};

  const q = {
    num: qRaw.num,
    type: qRaw.type || mergedOpts.questionType || 'other',
    stem: qRaw.stem || qRaw.prompt || qRaw.statement || '',
    options: qRaw.options || null,
    answer: String(qRaw.answer ?? qRaw.correctAnswer ?? '').trim().toUpperCase(),
    userAnswer: String(qRaw.userAnswer ?? mergedOpts.userAnswer ?? '').trim().toUpperCase(),
    analysis: qRaw.analysis || '',
    analysisStructured: qRaw.analysisStructured || null,
    evidenceText: qRaw.evidenceText || mergedOpts.evidenceText || '',
    evidenceQuote: qRaw.evidenceQuote || '',
    wordInfo: qRaw.wordInfo || mergedOpts.wordBankItem || null,
  };

  const paperId = mergedOpts.paperId || qRaw.paperId || '';
  const paperTitle = mergedOpts.paperTitle || qRaw.paperTitle || '';
  const qKey = mergedOpts.qKey || (paperId && q.num != null ? `${paperId}::${q.num}` : `q::${q.num ?? Math.random()}`);
  const isWrong = Boolean(q.answer) && q.userAnswer !== q.answer;

  const data = normalizeStructuredAnalysis(q);
  const keyWords = extractKeyWords(buildVocabSourceText(q), 5);
  const savedSet = buildVocabSavedSet();

  const root = document.createElement('div');
  root.className = `friendly-analysis${isWrong ? ' is-wrong' : ''}${mergedOpts.compact ? ' compact' : ''}`;
  root.setAttribute('data-no-dict', '1');

  const blocks = [];

  // 1. Conclusion + optional stemZh
  const conclusionText =
    data.conclusion ||
    (q.answer ? `本题正确答案为 ${q.answer}。可结合上方原文依据与下方核心词汇理解句意。` : '暂无逐题解析。');

  blocks.push(`
    <div class="fa-block fa-conclusion">
      <div class="fa-block-title">🎯 一句话秒懂结论</div>
      ${data.stemZh ? `<div class="fa-stem-zh"><strong>题干大意：</strong>${escapeHtml(data.stemZh)}</div>` : ''}
      <div>${escapeHtml(conclusionText)}</div>
    </div>
  `);

  // 2. Grammar Tip (Cloze / grammar points)
  if (data.grammarTip) {
    blocks.push(`
      <div class="fa-block fa-grammar-tip">
        <div class="fa-block-title">💡 白话语法口诀</div>
        <div>${escapeHtml(data.grammarTip)}</div>
      </div>
    `);
  }

  // 3. Evidence Locate
  if (data.locate) {
    blocks.push(`
      <div class="fa-block fa-locate">
        <div class="fa-block-title">📍 原文定位句</div>
        <div>${escapeHtml(data.locate)}</div>
      </div>
    `);
  }

  // 4. Paraphrase pills
  if (data.paraphrases.length > 0) {
    blocks.push(`
      <div class="fa-block">
        <div class="fa-block-title">🔄 同义替换对照卡</div>
        <div class="fa-paraphrase-list">
          ${data.paraphrases
            .map(
              (p) => `
                <div class="fa-paraphrase-pill">
                  <span class="fa-paraphrase-src">${escapeHtml(p.source)}</span>
                  <span class="fa-paraphrase-arrow">↔</span>
                  <span class="fa-paraphrase-tgt">${escapeHtml(p.target)}</span>
                  ${p.note ? `<span class="fa-paraphrase-note">(${escapeHtml(p.note)})</span>` : ''}
                </div>
              `
            )
            .join('')}
        </div>
      </div>
    `);
  }

  // 5. Distractors error checklist
  if (data.distractors.length > 0) {
    blocks.push(`
      <div class="fa-block">
        <div class="fa-block-title">❌ 逐项排坑清单</div>
        <div class="fa-distractor-list">
          ${data.distractors
            .map((d) => {
              const tagCls = DISTRACTOR_TAG_CLASS_MAP[d.tag] || 'fa-tag-other';
              return `
                <div class="fa-distractor-item">
                  ${d.option ? `<span class="fa-distractor-opt">${escapeHtml(d.option)}</span>` : ''}
                  <span class="fa-distractor-tag ${tagCls}" data-tag="${escapeHtml(d.tag)}">${escapeHtml(d.tag)}</span>
                  <span class="fa-distractor-reason">${escapeHtml(d.reason)}</span>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `);
  }

  // 6. Offline Core Vocab Strip
  if (keyWords.length > 0) {
    blocks.push(`
      <div class="fa-block">
        <div class="fa-block-title">📖 本题核心生词条（离线词典 · 一键收藏）</div>
        <div class="fa-vocab-strip">
          ${keyWords
            .map((kw, idx) => {
              const isSaved = savedSet.has(kw.word.toLowerCase()) || savedSet.has(kw.base.toLowerCase());
              return `
                <div class="fa-vocab-chip" data-kw-idx="${idx}">
                  <span class="fa-vocab-word">${escapeHtml(kw.word)}</span>
                  ${kw.phonetic ? `<span class="fa-vocab-phonetic">${escapeHtml(kw.phonetic)}</span>` : ''}
                  <span class="fa-vocab-meaning">${escapeHtml(kw.meaning)}</span>
                  <button
                    type="button"
                    class="fa-vocab-add-btn${isSaved ? ' added' : ''}"
                    data-fa-add-vocab="${idx}"
                    ${isSaved ? 'aria-pressed="true"' : ''}
                  >${isSaved ? '✓ 已收' : '+ 生词本'}</button>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `);
  }

  // 7. Single-question AI plain tutor box
  blocks.push(`
    <div class="ai-tutor-box">
      <div class="row-between">
        <button type="button" class="btn btn-secondary btn-sm ai-tutor-btn" data-fa-ai-tutor="1">
          🤖 还是没懂？让 AI 用大白话讲透
        </button>
      </div>
      <div data-fa-ai-mount="1"></div>
    </div>
  `);

  root.innerHTML = blocks.join('');
  containerEl.innerHTML = '';
  containerEl.appendChild(root);

  // Bind 1-click "+ 生词本" buttons
  root.querySelectorAll('[data-fa-add-vocab]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const kw = keyWords[Number(btn.dataset.faAddVocab)];
      if (!kw) return;
      const contextSentence = String(q.evidenceText || q.evidenceQuote || q.stem || '').trim().slice(0, 300);
      addVocab({
        word: kw.word,
        base: kw.base,
        phonetic: kw.phonetic,
        meaning: kw.meaning,
        sentence: contextSentence,
        paperId,
        paperTitle,
      });
      btn.classList.add('added');
      btn.textContent = '✓ 已收';
      btn.setAttribute('aria-pressed', 'true');
      mergedOpts.showToast?.(`已将「${kw.word}」收入生词本`, 'success', 1800);
      mergedOpts.refreshHeader?.();
    });
  });

  // Bind AI plain-Chinese tutor button
  const aiBtn = root.querySelector('[data-fa-ai-tutor]');
  const aiMount = root.querySelector('[data-fa-ai-mount]');
  aiBtn?.addEventListener('click', async (e) => {
    e.stopPropagation();
    const origText = aiBtn.textContent;
    aiBtn.disabled = true;
    aiBtn.textContent = '⏳ AI 正在用大白话拆解这道题...';

    const res = await explainQuestionSimply({
      qKey,
      questionType: q.type,
      stem: q.stem,
      options: q.options,
      userAnswer: q.userAnswer,
      answer: q.answer,
      evidenceText: q.evidenceText || data.locate || q.evidenceQuote,
      analysis: q.analysis,
    });

    if (res.ok && res.data) {
      aiMount.innerHTML = renderAiTutorDataHtml(res.data, res.cached);
      aiBtn.textContent = '🤖 已生成大白话精讲';
      aiBtn.disabled = false;
    } else if (res.needsApiKey) {
      aiMount.innerHTML = `
        <div class="ai-tutor-empty" style="margin-top:10px;">
          <div>${escapeHtml(res.message)}</div>
          <button type="button" class="btn btn-primary btn-sm" style="margin-top:8px;" data-fa-go-settings="1">
            ⚙️ 前往「设置」配置 AI API Key
          </button>
        </div>
      `;
      aiMount.querySelector('[data-fa-go-settings]')?.addEventListener('click', () => {
        mergedOpts.navigate?.('settings');
      });
      aiBtn.textContent = origText;
      aiBtn.disabled = false;
    } else {
      aiMount.innerHTML = `
        <div class="ai-tutor-empty" style="margin-top:10px;">
          <span class="text-danger">${escapeHtml(res.message || 'AI 讲解生成失败，请稍后重试。')}</span>
        </div>
      `;
      aiBtn.textContent = origText;
      aiBtn.disabled = false;
    }
  });

  return root;
}

/* ==========================================================================
   Main Review View (renderReviewView)
   ========================================================================== */

export async function renderReviewView(containerEl, ctx = {}) {
  injectReviewStyles();

  const { manifest, loadPaper, navigate, showToast, refreshHeader } = ctx;
  const state = loadState();

  let attempt = ctx.attempt || null;
  let paper = ctx.paper || null;

  if (!attempt && ctx.params?.attemptId) {
    attempt = getAttemptById(ctx.params.attemptId);
  }
  if (!paper && attempt?.paperId && typeof loadPaper === 'function') {
    paper = await loadPaper(attempt.paperId);
  }
  if (!paper && ctx.params?.paperId && typeof loadPaper === 'function') {
    paper = await loadPaper(ctx.params.paperId);
  }

  // Empty state if neither paper nor attempt is available
  if (!paper) {
    const papers = manifest?.papers || [];
    containerEl.innerHTML = `
      <div class="page-container narrow">
        <div class="card empty-state">
          <div class="empty-state-icon">📊</div>
          <h2 class="card-title">还没有可复盘的做题记录</h2>
          <p class="text-muted">完成一次模拟考或专项刷题后，即可在此查看 710 分制成绩单、精听双语复盘与逐题保姆级精解。</p>
          <div class="row-wrap" style="justify-content:center; margin-top:16px;">
            <button type="button" class="btn btn-primary" id="rev-go-home">前往首页开始刷题</button>
            ${
              papers.length
                ? `<button type="button" class="btn btn-secondary" id="rev-browse-first">直接浏览「${escapeHtml(papers[0].title)}」解析</button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
    containerEl.querySelector('#rev-go-home')?.addEventListener('click', () => navigate?.('dashboard'));
    containerEl.querySelector('#rev-browse-first')?.addEventListener('click', () =>
      navigate?.('review', { paperId: papers[0].id })
    );
    return () => {};
  }

  // Synthesize a read-only viewing attempt if user browses paper analysis directly
  const isPersistedAttempt = Boolean(attempt && attempt.id);
  if (!attempt) {
    attempt = {
      id: null,
      paperId: paper.id,
      paperTitle: paper.title,
      mode: 'browse',
      section: 'all',
      timestamp: new Date().toISOString(),
      answers: {},
      writingText: '',
      translationText: '',
      subjectiveScores: {},
      aiGrades: {},
      score: scoreAttempt(paper, {}, {}),
    };
  } else {
    attempt = {
      ...attempt,
      answers: attempt.answers || {},
      subjectiveScores: { ...(attempt.subjectiveScores || {}) },
      aiGrades: { ...(attempt.aiGrades || {}) },
    };
    if (!attempt.writingText && attempt.answers?.writing) {
      attempt.writingText = attempt.answers.writing;
    }
    if (!attempt.translationText && attempt.answers?.translation) {
      attempt.translationText = attempt.answers.translation;
    }
    attempt.score = scoreAttempt(paper, attempt.answers, attempt.subjectiveScores);
  }

  let activeTab = 'listening';
  if (
    attempt.section === 'cloze' ||
    attempt.section === 'matching' ||
    attempt.section === 'careful' ||
    attempt.section === 'reading'
  ) {
    activeTab = 'reading';
  } else if (attempt.section === 'writing' || attempt.section === 'translation') {
    activeTab = 'subjective';
  }

  let showZh = true;
  let onlyWrong = false;
  let audioCtrl = null;
  let detachPopover = null;

  const destroyActiveTools = () => {
    if (audioCtrl) {
      audioCtrl.destroy();
      audioCtrl = null;
    }
    if (detachPopover) {
      detachPopover();
      detachPopover = null;
    }
  };

  function collectAudioRanges() {
    const ranges = [];
    for (const sec of paper.part2_listening?.sections || []) {
      for (const grp of sec.groups || []) {
        if (Array.isArray(grp.audioRange) && typeof grp.audioRange[0] === 'number') {
          ranges.push({
            label: grp.label || `Section ${sec.section}`,
            start: grp.audioRange[0],
            end: typeof grp.audioRange[1] === 'number' ? grp.audioRange[1] : null,
          });
        }
      }
    }
    return ranges;
  }

  function renderScoreHeaderHtml() {
    const sc = attempt.score;
    const pct = Math.min(100, Math.max(0, (sc.total710 / CET4_WEIGHTS.TOTAL_MAX) * 100));
    const passPct = (CET4_WEIGHTS.PASS_LINE / CET4_WEIGHTS.TOTAL_MAX) * 100;
    const gap = Math.max(0, Math.round((CET4_WEIGHTS.PASS_LINE - sc.total710) * 10) / 10);
    const fillCls = sc.passed ? 'success' : sc.total710 >= 360 ? 'warning' : 'danger';

    const st = sc.sectionStats || {};
    const modeLabel =
      attempt.mode === 'strict'
        ? '标准仿真模考'
        : attempt.mode === 'free'
        ? '宽松模考'
        : attempt.mode === 'practice'
        ? '专项练习'
        : '解析浏览模式';

    const ungradedNotes = [];
    if (!sc.writingGraded) ungradedNotes.push('写作待自评');
    if (!sc.translationGraded) ungradedNotes.push('翻译待自评');

    return `
      <div class="card review-score-hero">
        <div class="row-between">
          <div>
            <div class="row-wrap" style="gap:8px; margin-bottom:6px;">
              <span class="badge badge-primary">${modeLabel}</span>
              ${
                sc.passed
                  ? `<span class="badge badge-success">🎉 已达 425 及格线</span>`
                  : `<span class="badge badge-warning">距 425 线差 ${gap} 分</span>`
              }
              ${
                ungradedNotes.length
                  ? `<span class="badge">${ungradedNotes.join(' · ')}（可切至「写作与翻译」打分实时计入）</span>`
                  : ''
              }
            </div>
            <div class="row" style="align-items:baseline; gap:12px;">
              <span class="review-score-big ${sc.passed ? 'text-success' : ''}">${sc.total710.toFixed(1)}</span>
              <span class="text-secondary">/ 710.0 分（客观题 ${sc.objectiveScore.toFixed(1)} / ${sc.objectiveMax} · 对 ${sc.correctCount}/${sc.totalObjective} 题）</span>
            </div>
          </div>
          <div class="row-wrap">
            <button type="button" class="btn btn-secondary btn-sm" id="rev-goto-subjective">✍️ 去评写作/翻译</button>
            <button type="button" class="btn btn-primary btn-sm" id="rev-retake">🔄 再刷本套</button>
          </div>
        </div>

        <div class="review-pass-track">
          <span class="review-pass-label" style="left:${passPct.toFixed(2)}%;">425 及格线</span>
          <div class="progress-bar" style="height:12px;">
            <div class="progress-bar-fill ${fillCls}" style="width:${pct.toFixed(2)}%;"></div>
            <div class="progress-pass-line" style="left:${passPct.toFixed(2)}%;" title="425 及格线"></div>
          </div>
          <div class="row-between text-muted" style="font-size:0.76rem; margin-top:4px;">
            <span>0</span>
            <span>客观题满分 497</span>
            <span>710</span>
          </div>
        </div>

        <div class="stat-grid" style="margin-top:14px;">
          <div class="stat-card">
            <span class="stat-label">写作 (15%)</span>
            <span class="stat-value">${sc.writing.toFixed(1)}</span>
            <span class="stat-sub">满分 106.5 · ${sc.writingGraded ? '已评分' : '待自评/AI批改'}</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">听力 (35%)</span>
            <span class="stat-value">${sc.listening.toFixed(1)}</span>
            <span class="stat-sub">满分 248.5 · 对 ${st.listening?.correct ?? 0}/${st.listening?.total ?? 25} (${st.listening?.accuracy ?? 0}%)</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">阅读 (35%)</span>
            <span class="stat-value">${sc.reading.toFixed(1)}</span>
            <span class="stat-sub">选词 ${st.cloze?.correct ?? 0}/10 · 匹配 ${st.matching?.correct ?? 0}/10 · 仔细 ${st.careful?.correct ?? 0}/10</span>
          </div>
          <div class="stat-card">
            <span class="stat-label">翻译 (15%)</span>
            <span class="stat-value">${sc.translation.toFixed(1)}</span>
            <span class="stat-sub">满分 106.5 · ${sc.translationGraded ? '已评分' : '待自评/AI批改'}</span>
          </div>
        </div>
      </div>
    `;
  }

  function renderBookmarkBtn(qMeta) {
    const qKey = `${paper.id}::${qMeta.num}`;
    const starred = isBookmarked(qKey);
    return `
      <button
        type="button"
        class="q-flag-btn ${starred ? 'active' : ''}"
        data-bookmark-num="${qMeta.num}"
        data-bookmark-type="${escapeHtml(qMeta.type)}"
        title="${starred ? '已加入疑难收藏夹' : '收藏到疑难收藏夹'}"
      >${starred ? '★' : '☆'}</button>
    `;
  }

  function renderListeningTabHtml(pendingFriendlyMounts) {
    const sections = paper.part2_listening?.sections || [];
    let html = `
      <div class="review-sticky-audio" id="review-audio-mount"></div>
    `;

    for (const sec of sections) {
      html += `<div class="stack" style="margin-bottom:22px;">`;
      html += `<h3 class="card-title" style="font-size:1.12rem;">Section ${escapeHtml(sec.section)} · ${escapeHtml(sec.title || '')}</h3>`;

      for (const grp of sec.groups || []) {
        const questions = grp.questions || [];
        const visibleQuestions = onlyWrong
          ? questions.filter((q) => getUserAns(attempt.answers, q.num) !== String(q.answer || '').toUpperCase())
          : questions;
        if (onlyWrong && visibleQuestions.length === 0) continue;

        const hasRange = Array.isArray(grp.audioRange) && typeof grp.audioRange[0] === 'number';
        const transcript = grp.transcript || [];

        html += `<div class="card">`;
        html += `
          <div class="card-header">
            <h4 class="card-title">${escapeHtml(grp.label || grp.groupId || '')}</h4>
            ${
              hasRange
                ? `<button type="button" class="btn btn-secondary btn-sm" data-play-range="${grp.audioRange[0]},${grp.audioRange[1] ?? ''}">▶ 播放本段 (${formatTime(grp.audioRange[0])})</button>`
                : ''
            }
          </div>
        `;

        if (transcript.length) {
          html += `<div class="stack-sm passage-body" style="margin-bottom:16px;">`;
          for (const line of transcript) {
            const hasEv = Array.isArray(line.evidenceFor) && line.evidenceFor.length > 0;
            const hasTs = typeof line.startSec === 'number' && Number.isFinite(line.startSec);
            html += `
              <div class="transcript-line ${hasEv ? 'has-evidence' : ''}">
                <div>
                  ${
                    hasTs
                      ? `<button type="button" class="timestamp-btn" data-seek="${line.startSec}" data-no-dict="1">▶ ${formatTime(line.startSec)}</button>`
                      : ''
                  }
                  ${line.speaker ? `<span class="transcript-speaker">${escapeHtml(line.speaker)}:</span>` : ''}
                  <span>${escapeHtml(line.en || '')}</span>
                  ${
                    hasEv
                      ? `<span class="badge badge-success" style="margin-left:6px;" data-no-dict="1">Q${line.evidenceFor.join(', Q')} 答案依据</span>`
                      : ''
                  }
                </div>
                ${showZh && line.zh ? `<div class="bilingual-zh" data-no-dict="1">${escapeHtml(line.zh)}</div>` : ''}
              </div>
            `;
          }
          html += `</div>`;
        }

        const groupTranscriptEn = transcript.map((t) => t.en || '').join(' ');

        for (const q of visibleQuestions) {
          const userAns = getUserAns(attempt.answers, q.num);
          const rightAns = String(q.answer || '').trim().toUpperCase();
          const isRight = userAns && userAns === rightAns;
          const hasHint = typeof q.audioHintSec === 'number' && Number.isFinite(q.audioHintSec);
          const mountId = `rev-fa-q-${q.num}`;

          const evLines = transcript
            .filter((t) => Array.isArray(t.evidenceFor) && t.evidenceFor.includes(Number(q.num)))
            .map((t) => t.en || '')
            .join(' ');

          pendingFriendlyMounts.push({
            mountId,
            questionData: {
              num: q.num,
              type: 'listening',
              stem: q.prompt || q.stem || `Question ${q.num}`,
              options: q.options || null,
              answer: rightAns,
              userAnswer: userAns,
              analysis: q.analysis || '',
              analysisStructured: q.analysisStructured || null,
              evidenceText: evLines || groupTranscriptEn.slice(0, 400),
            },
          });

          html += `
            <div class="q-card" data-q-num="${q.num}">
              <div class="q-card-header">
                <span class="q-num ${isRight ? 'answered' : ''}">Q${q.num}</span>
                <div class="q-stem">${escapeHtml(q.prompt || q.stem || `Question ${q.num}`)}</div>
                <div class="q-actions">
                  ${
                    hasHint
                      ? `<button type="button" class="btn btn-ghost btn-sm" data-seek="${q.audioHintSec}">🎧 听原音 ${formatTime(q.audioHintSec)}</button>`
                      : ''
                  }
                  <span class="badge ${isRight ? 'badge-success' : 'badge-danger'}">
                    ${isRight ? `✓ 选 ${userAns}` : `你的答案: ${userAns || '未选'} · 正确: ${rightAns}`}
                  </span>
                  ${renderBookmarkBtn({ num: q.num, type: 'listening' })}
                </div>
              </div>
              <div class="option-list">
                ${Object.entries(q.options || {})
                  .map(([letter, text]) => {
                    const L = letter.toUpperCase();
                    let cls = '';
                    if (L === rightAns) cls = 'correct';
                    else if (L === userAns && userAns !== rightAns) cls = 'wrong';
                    return `
                      <div class="option-row ${cls}">
                        <div class="option-main-btn" style="cursor:default;">
                          <span class="option-letter">${escapeHtml(L)}</span>
                          <span class="option-text">${escapeHtml(text)}</span>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
              <div id="${mountId}" style="margin-top:12px;"></div>
            </div>
          `;
        }

        html += `</div>`;
      }
      html += `</div>`;
    }

    return html;
  }

  function renderReadingTabHtml(pendingFriendlyMounts) {
    const reading = paper.part3_reading || {};
    const cloze = reading.sectionA_cloze;
    const matching = reading.sectionB_matching;
    const careful = reading.sectionC_careful;

    let html = '';

    // Section A: Cloze
    if (cloze) {
      const wbByLetter = {};
      for (const wb of cloze.wordBank || []) {
        if (wb?.letter) wbByLetter[String(wb.letter).toUpperCase()] = wb;
      }
      const qByNum = {};
      for (const q of cloze.questions || []) {
        qByNum[Number(q.num)] = q;
      }

      const renderedPassage = escapeHtml(cloze.passage || '').replace(/\{\{(\d+)\}\}/g, (_, numStr) => {
        const num = Number(numStr);
        const q = qByNum[num];
        const rightAns = String(q?.answer || '').toUpperCase();
        const userAns = getUserAns(attempt.answers, num);
        const isRight = userAns && userAns === rightAns;
        const rightWord = wbByLetter[rightAns]?.word || rightAns;
        const userWord = wbByLetter[userAns]?.word || userAns;
        const label = isRight
          ? `${rightAns}. ${rightWord}`
          : `${userAns ? `${userAns}(${userWord}) → ` : ''}${rightAns}. ${rightWord}`;
        return `<span class="cloze-blank ${isRight ? 'correct' : 'wrong'}" data-no-dict="1"><span class="cloze-num">${num}</span>${escapeHtml(label)}</span>`;
      });

      const clozeQs = onlyWrong
        ? (cloze.questions || []).filter((q) => getUserAns(attempt.answers, q.num) !== String(q.answer || '').toUpperCase())
        : (cloze.questions || []);

      html += `
        <div class="card" style="margin-bottom:20px;">
          <div class="card-header">
            <h3 class="card-title">Section A · 选词填空（Q26–Q35，每题 3.55 分）</h3>
            <span class="badge badge-primary">含词库词性标注 & 白话语法口诀</span>
          </div>
          <div class="passage-body" style="margin-bottom:14px;">${renderedPassage.replace(/\n/g, '<br><br>')}</div>
          ${
            showZh && cloze.passageZh
              ? `<div class="bilingual-zh" style="margin-bottom:16px;" data-no-dict="1"><strong>全文参考译文：</strong><br>${escapeHtml(cloze.passageZh).replace(/\n/g, '<br>')}</div>`
              : ''
          }
          <h4 class="form-label" style="margin-bottom:8px;">词库全览（附词性与中文释义）</h4>
          <div class="word-bank-grid" style="margin-bottom:16px;">
            ${(cloze.wordBank || [])
              .map(
                (wb) => `
                  <div class="word-bank-review-chip">
                    <div>
                      <span class="word-chip-letter">${escapeHtml(wb.letter)}</span>
                      <strong class="word-chip-word">${escapeHtml(wb.word)}</strong>
                      ${wb.pos ? `<span class="tag" style="margin-left:4px;">${escapeHtml(wb.pos)}</span>` : ''}
                    </div>
                    ${wb.meaning ? `<div class="text-secondary" style="font-size:0.8rem;" data-no-dict="1">${escapeHtml(wb.meaning)}</div>` : ''}
                  </div>
                `
              )
              .join('')}
          </div>
          <div class="stack-sm">
            ${clozeQs
              .map((q) => {
                const userAns = getUserAns(attempt.answers, q.num);
                const rightAns = String(q.answer || '').toUpperCase();
                const isRight = userAns && userAns === rightAns;
                const wb = wbByLetter[rightAns];
                const mountId = `rev-fa-q-${q.num}`;

                // Extract sentence surrounding {{num}} for vocab & AI tutor context
                const blankSnippetMatch = String(cloze.passage || '').match(
                  new RegExp(`[^.!?\\n]*\\{\\{${q.num}\\}\\}[^.!?\\n]*[.!?]?`)
                );

                pendingFriendlyMounts.push({
                  mountId,
                  questionData: {
                    num: q.num,
                    type: 'cloze',
                    stem: `选词填空第 ${q.num} 空：${wb ? `${rightAns}. ${wb.word} (${wb.pos || ''})` : rightAns}`,
                    options: null,
                    answer: rightAns,
                    userAnswer: userAns,
                    analysis: q.analysis || '',
                    analysisStructured: q.analysisStructured || null,
                    evidenceText: blankSnippetMatch ? blankSnippetMatch[0].trim() : '',
                    wordInfo: wb || null,
                  },
                });

                return `
                  <div class="q-card">
                    <div class="q-card-header">
                      <span class="q-num ${isRight ? 'answered' : ''}">Q${q.num}</span>
                      <div class="q-stem">
                        正确答案：<strong>${escapeHtml(rightAns)}. ${escapeHtml(wb?.word || '')}</strong>
                        ${wb?.pos ? `<span class="tag">${escapeHtml(wb.pos)}</span>` : ''}
                        ${wb?.meaning ? `<span class="text-secondary" style="font-weight:400; margin-left:6px;">${escapeHtml(wb.meaning)}</span>` : ''}
                      </div>
                      <div class="q-actions">
                        <span class="badge ${isRight ? 'badge-success' : 'badge-danger'}">${isRight ? '✓ 正确' : `你的选择: ${userAns || '未填'}`}</span>
                        ${renderBookmarkBtn({ num: q.num, type: 'cloze' })}
                      </div>
                    </div>
                    <div id="${mountId}" style="margin-top:10px;"></div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    }

    // Section B: Matching
    if (matching) {
      const paraMap = {};
      for (const p of matching.paragraphs || []) {
        if (p?.label) paraMap[String(p.label).toUpperCase()] = p;
      }

      const matchQs = onlyWrong
        ? (matching.questions || []).filter((q) => getUserAns(attempt.answers, q.num) !== String(q.answer || '').toUpperCase())
        : (matching.questions || []);

      html += `
        <div class="card" style="margin-bottom:20px;">
          <div class="card-header">
            <h3 class="card-title">Section B · 长篇匹配（Q36–Q45，每题 7.1 分）</h3>
          </div>
          ${matching.title ? `<h4 class="passage-title">${escapeHtml(matching.title)}</h4>` : ''}
          <details style="margin-bottom:16px;" open>
            <summary class="btn btn-ghost btn-sm" style="margin-bottom:10px;">📖 展开/折叠长篇原文</summary>
            <div class="passage-body">
              ${(matching.paragraphs || [])
                .map(
                  (p) => `
                    <div class="passage-para" id="rev-match-para-${escapeHtml(p.label)}">
                      <span class="para-label-pill para-label">${escapeHtml(p.label)}</span>
                      <span>${escapeHtml(p.en || '')}</span>
                      ${showZh && p.zh ? `<div class="bilingual-zh" data-no-dict="1">${escapeHtml(p.zh)}</div>` : ''}
                    </div>
                  `
                )
                .join('')}
            </div>
          </details>
          <div class="stack-sm">
            ${matchQs
              .map((q) => {
                const userAns = getUserAns(attempt.answers, q.num);
                const rightAns = String(q.answer || '').toUpperCase();
                const isRight = userAns && userAns === rightAns;
                const mountId = `rev-fa-q-${q.num}`;

                pendingFriendlyMounts.push({
                  mountId,
                  questionData: {
                    num: q.num,
                    type: 'matching',
                    stem: q.statement || q.stem || '',
                    options: null,
                    answer: rightAns,
                    userAnswer: userAns,
                    analysis: q.analysis || '',
                    analysisStructured: q.analysisStructured || null,
                    evidenceQuote: q.evidenceQuote || '',
                    evidenceText: q.evidenceQuote || paraMap[rightAns]?.en || '',
                  },
                });

                return `
                  <div class="q-card">
                    <div class="q-card-header">
                      <span class="q-num ${isRight ? 'answered' : ''}">Q${q.num}</span>
                      <div class="q-stem">${escapeHtml(q.statement || q.stem || '')}</div>
                      <div class="q-actions">
                        <span class="badge ${isRight ? 'badge-success' : 'badge-danger'}">${isRight ? `✓ ${rightAns} 段` : `你选 ${userAns || '空'} · 正确 ${rightAns} 段`}</span>
                        ${renderBookmarkBtn({ num: q.num, type: 'matching' })}
                      </div>
                    </div>
                    <div id="${mountId}" style="margin-top:10px;"></div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    }

    // Section C: Careful Reading
    if (careful) {
      for (const p of careful.passages || []) {
        const pQs = onlyWrong
          ? (p.questions || []).filter((q) => getUserAns(attempt.answers, q.num) !== String(q.answer || '').toUpperCase())
          : (p.questions || []);
        if (onlyWrong && pQs.length === 0) continue;

        const evidenceMap = {};
        for (const q of p.questions || []) {
          if (q.evidencePara) {
            const idx = Number(q.evidencePara);
            evidenceMap[idx] = evidenceMap[idx] || [];
            evidenceMap[idx].push(`Q${q.num}`);
          }
        }
        const paragraphsZh = Array.isArray(p.paragraphsZh) ? p.paragraphsZh : [];

        html += `
          <div class="card" style="margin-bottom:20px;">
            <div class="card-header">
              <h3 class="card-title">Section C · 仔细阅读 Passage ${escapeHtml(p.passageIndex || '')}（每题 14.2 分）</h3>
            </div>
            <div class="passage-body" style="margin-bottom:16px;">
              ${(p.paragraphs || [])
                .map((para, idx) => {
                  const pNum = idx + 1;
                  const evQs = evidenceMap[pNum];
                  const zhText = paragraphsZh[idx] || '';
                  return `
                    <div class="passage-para ${evQs ? 'evidence-active' : ''}">
                      <span class="para-label-pill para-label">P${pNum}</span>
                      <span>${escapeHtml(para)}</span>
                      ${evQs ? `<span class="badge badge-success" style="margin-left:6px;" data-no-dict="1">${evQs.join(', ')} 依据段</span>` : ''}
                      ${showZh && zhText ? `<div class="bilingual-zh" data-no-dict="1">${escapeHtml(zhText)}</div>` : ''}
                    </div>
                  `;
                })
                .join('')}
            </div>
            <div class="stack-sm">
              ${pQs
                .map((q) => {
                  const userAns = getUserAns(attempt.answers, q.num);
                  const rightAns = String(q.answer || '').toUpperCase();
                  const isRight = userAns && userAns === rightAns;
                  const mountId = `rev-fa-q-${q.num}`;
                  const evParaText = q.evidencePara ? p.paragraphs?.[Number(q.evidencePara) - 1] || '' : '';

                  pendingFriendlyMounts.push({
                    mountId,
                    questionData: {
                      num: q.num,
                      type: 'careful',
                      stem: q.stem || '',
                      options: q.options || null,
                      answer: rightAns,
                      userAnswer: userAns,
                      analysis: q.analysis || '',
                      analysisStructured: q.analysisStructured || null,
                      evidenceText: evParaText || (p.paragraphs || []).slice(0, 2).join(' '),
                    },
                  });

                  return `
                    <div class="q-card">
                      <div class="q-card-header">
                        <span class="q-num ${isRight ? 'answered' : ''}">Q${q.num}</span>
                        <div class="q-stem">${escapeHtml(q.stem || '')}</div>
                        <div class="q-actions">
                          <span class="badge ${isRight ? 'badge-success' : 'badge-danger'}">
                            ${isRight ? `✓ 选 ${userAns}` : `你选 ${userAns || '未选'} · 正确 ${rightAns}`}
                          </span>
                          ${renderBookmarkBtn({ num: q.num, type: 'careful' })}
                        </div>
                      </div>
                      <div class="option-list">
                        ${Object.entries(q.options || {})
                          .map(([letter, text]) => {
                            const L = letter.toUpperCase();
                            let cls = '';
                            if (L === rightAns) cls = 'correct';
                            else if (L === userAns && userAns !== rightAns) cls = 'wrong';
                            return `
                              <div class="option-row ${cls}">
                                <div class="option-main-btn" style="cursor:default;">
                                  <span class="option-letter">${escapeHtml(L)}</span>
                                  <span class="option-text">${escapeHtml(text)}</span>
                                </div>
                              </div>
                            `;
                          })
                          .join('')}
                      </div>
                      <div id="${mountId}" style="margin-top:12px;"></div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `;
      }
    }

    return html;
  }

  function renderTierSelector(kind, currentRatio) {
    return `
      <div style="margin-top:14px;">
        <div class="row-between" style="margin-bottom:8px;">
          <strong style="font-size:0.92rem;">五档对照自评（点击即刻更新 710 总分）</strong>
          <span class="text-muted" style="font-size:0.82rem;">当前得分：<strong>${
            kind === 'writing' ? attempt.score.writing.toFixed(1) : attempt.score.translation.toFixed(1)
          } / 106.5</strong></span>
        </div>
        <div class="tier-grid">
          ${SUBJECTIVE_TIERS.map((t) => {
            const selected =
              typeof currentRatio === 'number' && Math.abs(currentRatio - t.ratio) < 0.03;
            return `
              <button
                type="button"
                class="tier-btn ${selected ? 'selected' : ''}"
                data-tier-kind="${kind}"
                data-tier-ratio="${t.ratio}"
                title="${escapeHtml(t.desc)}"
              >
                <span class="tier-btn-pts">${t.points} 分</span>
                <span class="tier-btn-label">${escapeHtml(t.label)}</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function renderAiGradeBox(kind, gradeObj) {
    if (!gradeObj) return '';
    return `
      <div class="ai-grade-panel" data-ai-result="${kind}">
        <div class="row-between" style="margin-bottom:8px;">
          <strong>✨ AI 批改报告</strong>
          <span class="badge badge-primary">估分 ${gradeObj.estimatedPoints} / ${gradeObj.maxPoints} 分（${Math.round(gradeObj.scoreRatio * 100)}%）</span>
        </div>
        <p style="margin:6px 0 10px;">${escapeHtml(gradeObj.feedback || '')}</p>
        ${
          gradeObj.grammarIssues?.length
            ? `
              <div style="margin-bottom:10px;">
                <div class="form-label" style="margin-bottom:4px;">语法与表达优化建议：</div>
                <ul style="margin:0; padding-left:18px; font-size:0.9rem;">
                  ${gradeObj.grammarIssues.map((g) => `<li>${escapeHtml(g)}</li>`).join('')}
                </ul>
              </div>
            `
            : ''
        }
        ${
          gradeObj.improvedVersion
            ? `
              <div>
                <div class="form-label" style="margin-bottom:4px;">润色提升版：</div>
                <div class="subjective-box passage-body">${escapeHtml(gradeObj.improvedVersion)}</div>
              </div>
            `
            : ''
        }
      </div>
    `;
  }

  function renderSubjectiveTabHtml() {
    const w = paper.part1_writing || {};
    const tr = paper.part4_translation || {};
    const userWriting = attempt.writingText || attempt.answers?.writing || '';
    const userTrans = attempt.translationText || attempt.answers?.translation || '';

    return `
      <div class="stack-lg">
        <!-- Part 1: Writing -->
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Part I · 写作复盘（Writing · 满分 106.5 分）</h3>
            <button type="button" class="btn btn-primary btn-sm" id="btn-ai-writing">✨ AI 智能批改写作</button>
          </div>
          ${w.directions ? `<div class="passage-directions">${escapeHtml(w.directions)}</div>` : ''}

          <div class="grid-2">
            <div class="stack-sm">
              <div class="row-between">
                <label class="form-label" for="rev-writing-input">你的作文（可补充或修改后点 AI 批改）</label>
                <span class="tag" id="rev-writing-wc">${countEnglishWords(userWriting)} 词</span>
              </div>
              <textarea id="rev-writing-input" class="textarea" placeholder="未作答（可在此补写或粘贴作文以使用 AI 批改）...">${escapeHtml(userWriting)}</textarea>
            </div>
            <div class="stack-sm">
              <div class="form-label">官方参考范文</div>
              <div class="subjective-box passage-body">${escapeHtml(w.sampleEssay || '暂无参考范文')}</div>
              ${
                w.sampleTranslation && showZh
                  ? `<div class="bilingual-zh" data-no-dict="1"><strong>范文参考译文：</strong><br>${escapeHtml(w.sampleTranslation)}</div>`
                  : ''
              }
              ${
                w.scoringPoints?.length
                  ? `<div class="analysis-box" data-no-dict="1"><strong>评分要点：</strong><ul style="margin:6px 0 0; padding-left:18px;">${w.scoringPoints.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul></div>`
                  : ''
              }
              ${
                w.usefulExpressions?.length
                  ? `<div class="row-wrap">${w.usefulExpressions.map((u) => `<span class="tag">${escapeHtml(u)}</span>`).join('')}</div>`
                  : ''
              }
            </div>
          </div>

          ${renderTierSelector('writing', attempt.subjectiveScores?.writing)}
          <div id="ai-writing-mount">${renderAiGradeBox('writing', attempt.aiGrades?.writing)}</div>
        </div>

        <!-- Part 4: Translation -->
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Part IV · 翻译复盘（Translation · 满分 106.5 分）</h3>
            <button type="button" class="btn btn-primary btn-sm" id="btn-ai-translation">✨ AI 智能批改翻译</button>
          </div>
          ${tr.sourceZh ? `<div class="passage-directions" style="font-family:var(--font-sans);"><strong>中文原文：</strong>${escapeHtml(tr.sourceZh)}</div>` : ''}

          <div class="grid-2">
            <div class="stack-sm">
              <div class="row-between">
                <label class="form-label" for="rev-trans-input">你的译文</label>
                <span class="tag" id="rev-trans-wc">${countEnglishWords(userTrans)} 词</span>
              </div>
              <textarea id="rev-trans-input" class="textarea" placeholder="未作答（可在此补写译文以使用 AI 批改）...">${escapeHtml(userTrans)}</textarea>
            </div>
            <div class="stack-sm">
              <div class="form-label">参考译文</div>
              <div class="subjective-box passage-body">${escapeHtml(tr.referenceEn || '暂无参考译文')}</div>
              ${
                tr.keyPhrases?.length
                  ? `<div class="row-wrap">${tr.keyPhrases.map((k) => `<span class="tag">${escapeHtml(k)}</span>`).join('')}</div>`
                  : ''
              }
              ${tr.analysis ? `<div class="analysis-box" data-no-dict="1"><strong>翻译难点解析：</strong>${escapeHtml(tr.analysis)}</div>` : ''}
            </div>
          </div>

          ${renderTierSelector('translation', attempt.subjectiveScores?.translation)}
          <div id="ai-translation-mount">${renderAiGradeBox('translation', attempt.aiGrades?.translation)}</div>
        </div>
      </div>
    `;
  }

  function persistSubjectiveUpdate() {
    attempt.score = scoreAttempt(paper, attempt.answers, attempt.subjectiveScores);
    if (isPersistedAttempt) {
      updateAttempt(attempt.id, {
        writingText: attempt.writingText,
        translationText: attempt.translationText,
        answers: attempt.answers,
        subjectiveScores: attempt.subjectiveScores,
        aiGrades: attempt.aiGrades,
        score: attempt.score,
      });
    }
    const heroMount = containerEl.querySelector('#rev-score-hero-mount');
    if (heroMount) {
      heroMount.innerHTML = renderScoreHeaderHtml();
      bindHeroActions();
    }
  }

  function findQuestionMeta(num) {
    for (const sec of paper.part2_listening?.sections || []) {
      for (const grp of sec.groups || []) {
        for (const q of grp.questions || []) {
          if (Number(q.num) === num) {
            return {
              paperId: paper.id,
              paperTitle: paper.title,
              num,
              type: 'listening',
              stem: q.prompt || q.stem || `Listening Q${num}`,
              options: q.options || null,
              answer: q.answer,
              userAnswer: getUserAns(attempt.answers, num),
              analysis: q.analysis || '',
              analysisStructured: q.analysisStructured || null,
            };
          }
        }
      }
    }
    const cloze = paper.part3_reading?.sectionA_cloze;
    if (cloze) {
      const q = (cloze.questions || []).find((x) => Number(x.num) === num);
      if (q) {
        const opts = {};
        for (const wb of cloze.wordBank || []) opts[wb.letter] = `${wb.word}${wb.pos ? ` (${wb.pos})` : ''}`;
        return {
          paperId: paper.id,
          paperTitle: paper.title,
          num,
          type: 'cloze',
          stem: `选词填空 Q${num}`,
          options: opts,
          answer: q.answer,
          userAnswer: getUserAns(attempt.answers, num),
          analysis: q.analysis || '',
          analysisStructured: q.analysisStructured || null,
        };
      }
    }
    const matching = paper.part3_reading?.sectionB_matching;
    if (matching) {
      const q = (matching.questions || []).find((x) => Number(x.num) === num);
      if (q) {
        return {
          paperId: paper.id,
          paperTitle: paper.title,
          num,
          type: 'matching',
          stem: q.statement || q.stem || `Matching Q${num}`,
          options: null,
          answer: q.answer,
          userAnswer: getUserAns(attempt.answers, num),
          analysis: q.analysis || '',
          analysisStructured: q.analysisStructured || null,
        };
      }
    }
    for (const p of paper.part3_reading?.sectionC_careful?.passages || []) {
      const q = (p.questions || []).find((x) => Number(x.num) === num);
      if (q) {
        return {
          paperId: paper.id,
          paperTitle: paper.title,
          num,
          type: 'careful',
          stem: q.stem || '',
          options: q.options || null,
          answer: q.answer,
          userAnswer: getUserAns(attempt.answers, num),
          analysis: q.analysis || '',
          analysisStructured: q.analysisStructured || null,
        };
      }
    }
    return { paperId: paper.id, paperTitle: paper.title, num, type: 'other' };
  }

  function bindHeroActions() {
    containerEl.querySelector('#rev-goto-subjective')?.addEventListener('click', () => {
      activeTab = 'subjective';
      renderAll();
    });
    containerEl.querySelector('#rev-retake')?.addEventListener('click', () => {
      navigate?.('exam', { paperId: paper.id, mode: 'strict' });
    });
  }

  function renderAll() {
    destroyActiveTools();

    const paperHistory = (state.history || [])
      .filter((h) => h.paperId === paper.id)
      .slice()
      .reverse();

    const pendingFriendlyMounts = [];
    const tabHtml =
      activeTab === 'listening'
        ? renderListeningTabHtml(pendingFriendlyMounts)
        : activeTab === 'reading'
        ? renderReadingTabHtml(pendingFriendlyMounts)
        : renderSubjectiveTabHtml();

    containerEl.innerHTML = `
      <div class="page-container">
        <div class="page-header">
          <div>
            <h1 class="page-title">${escapeHtml(paper.title || paper.id)} · 保姆级复盘精解</h1>
            <p class="page-subtitle">
              ${attempt.timestamp ? `交卷时间：${formatDateTime(attempt.timestamp)}` : '真题解析总览'}
              ${attempt.durationSec ? ` · 用时 ${Math.max(1, Math.round(attempt.durationSec / 60))} 分钟` : ''}
            </p>
          </div>
          <div class="row-wrap">
            ${
              paperHistory.length > 1
                ? `<select class="select" id="rev-attempt-select" style="width:auto; min-width:200px;">
                    ${paperHistory
                      .map(
                        (h, idx) =>
                          `<option value="${escapeHtml(h.id)}" ${h.id === attempt.id ? 'selected' : ''}>
                            第 ${paperHistory.length - idx} 次 (${formatDateTime(h.timestamp)} · ${h.score?.total710 ?? '--'}分)
                          </option>`
                      )
                      .join('')}
                  </select>`
                : ''
            }
            <button type="button" class="btn btn-ghost" id="rev-back-dash">← 返回首页</button>
          </div>
        </div>

        <div id="rev-score-hero-mount">${renderScoreHeaderHtml()}</div>

        <div class="row-between" style="margin:20px 0 12px; gap:12px;">
          <div class="tabs" role="tablist">
            <button type="button" class="tab-btn ${activeTab === 'listening' ? 'active' : ''}" data-rev-tab="listening">🎧 听力精听 (Q1–25)</button>
            <button type="button" class="tab-btn ${activeTab === 'reading' ? 'active' : ''}" data-rev-tab="reading">📖 阅读精解 (Q26–55)</button>
            <button type="button" class="tab-btn ${activeTab === 'subjective' ? 'active' : ''}" data-rev-tab="subjective">✍️ 写作与翻译自评 / AI批改</button>
          </div>
        </div>

        <!-- Unified Bilingual & Filter Control Bar -->
        <div class="bilingual-toggle" data-no-dict="1">
          <div class="row-wrap" style="gap:12px;">
            <button type="button" class="btn btn-sm ${showZh ? 'btn-primary' : 'btn-secondary'}" id="rev-btn-bilingual" aria-pressed="${showZh ? 'true' : 'false'}">
              ${showZh ? '译 隐藏中文译文' : '译 显示中文译文'}
            </button>
            ${
              activeTab !== 'subjective'
                ? `<label class="row" style="cursor:pointer; font-size:0.9rem;">
                    <input type="checkbox" id="rev-toggle-wrong" ${onlyWrong ? 'checked' : ''} />
                    <span>仅看错题</span>
                  </label>`
                : ''
            }
          </div>
          <span class="text-muted" style="font-size:0.84rem;">💡 点击任意英文单词可查词、高亮或收进生词本；下方含离线核心词条与 AI 大白话精讲</span>
        </div>

        <div id="rev-tab-body" style="margin-top:14px;">
          ${tabHtml}
        </div>
      </div>
    `;

    // Mount all beginner-friendly structured analysis cards cleanly
    const faOpts = {
      paperId: paper.id,
      paperTitle: paper.title,
      navigate,
      showToast,
      refreshHeader,
    };
    for (const item of pendingFriendlyMounts) {
      const el = containerEl.querySelector(`#${item.mountId}`);
      if (el) {
        renderFriendlyAnalysis(el, item.questionData, faOpts);
      }
    }

    bindHeroActions();

    containerEl.querySelector('#rev-back-dash')?.addEventListener('click', () => navigate?.('dashboard'));
    containerEl.querySelector('#rev-attempt-select')?.addEventListener('change', (e) => {
      const nextId = e.target.value;
      if (nextId) navigate?.('review', { paperId: paper.id, attemptId: nextId, paper });
    });

    containerEl.querySelectorAll('[data-rev-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.revTab;
        renderAll();
      });
    });

    containerEl.querySelector('#rev-btn-bilingual')?.addEventListener('click', () => {
      showZh = !showZh;
      renderAll();
    });

    containerEl.querySelector('#rev-toggle-wrong')?.addEventListener('change', (e) => {
      onlyWrong = e.target.checked;
      renderAll();
    });

    const bodyEl = containerEl.querySelector('#rev-tab-body');

    // Mount audio player in listening tab
    if (activeTab === 'listening') {
      const mount = containerEl.querySelector('#review-audio-mount');
      if (mount) {
        const audioSrc = paper.audioPath ? `./${paper.audioPath.replace(/^\.?\//, '')}` : '';
        audioCtrl = createAudioPlayer(mount, {
          src: audioSrc,
          mode: 'review',
          audioRanges: collectAudioRanges(),
        });
      }

      bodyEl?.addEventListener('click', (e) => {
        const seekBtn = e.target.closest?.('[data-seek]');
        if (seekBtn && audioCtrl) {
          audioCtrl.seekTo(Number(seekBtn.dataset.seek));
          return;
        }
        const rangeBtn = e.target.closest?.('[data-play-range]');
        if (rangeBtn && audioCtrl) {
          const [s, en] = rangeBtn.dataset.playRange.split(',');
          audioCtrl.playRange(Number(s), en ? Number(en) : null);
        }
      });
    }

    // Bookmark toggle delegation (Listening & Reading)
    bodyEl?.addEventListener('click', (e) => {
      const bBtn = e.target.closest?.('[data-bookmark-num]');
      if (!bBtn) return;
      const num = Number(bBtn.dataset.bookmarkNum);
      const qKey = `${paper.id}::${num}`;
      const added = toggleBookmark(qKey, findQuestionMeta(num));
      bBtn.classList.toggle('active', added);
      bBtn.textContent = added ? '★' : '☆';
      showToast?.(added ? `已将 Q${num} 加入疑难收藏夹` : `已取消收藏 Q${num}`, 'info', 1800);
      refreshHeader?.();
    });

    // Subjective tab interactions
    if (activeTab === 'subjective') {
      const wInput = containerEl.querySelector('#rev-writing-input');
      const wCount = containerEl.querySelector('#rev-writing-wc');
      wInput?.addEventListener('input', () => {
        attempt.writingText = wInput.value;
        attempt.answers.writing = wInput.value;
        if (wCount) wCount.textContent = `${countEnglishWords(wInput.value)} 词`;
        if (isPersistedAttempt) {
          updateAttempt(attempt.id, { writingText: attempt.writingText, answers: attempt.answers });
        }
      });

      const tInput = containerEl.querySelector('#rev-trans-input');
      const tCount = containerEl.querySelector('#rev-trans-wc');
      tInput?.addEventListener('input', () => {
        attempt.translationText = tInput.value;
        attempt.answers.translation = tInput.value;
        if (tCount) tCount.textContent = `${countEnglishWords(tInput.value)} 词`;
        if (isPersistedAttempt) {
          updateAttempt(attempt.id, { translationText: attempt.translationText, answers: attempt.answers });
        }
      });

      containerEl.querySelectorAll('[data-tier-kind]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const kind = btn.dataset.tierKind;
          const ratio = Number(btn.dataset.tierRatio);
          attempt.subjectiveScores[kind] = ratio;
          persistSubjectiveUpdate();
          containerEl.querySelectorAll(`[data-tier-kind="${kind}"]`).forEach((b) => {
            b.classList.toggle('selected', b === btn);
          });
          showToast?.(
            `${kind === 'writing' ? '写作' : '翻译'}自评已更新，当前总分 ${attempt.score.total710.toFixed(1)} 分`,
            'success',
            2200
          );
        });
      });

      const bindAiBtn = (btnId, kind) => {
        const btn = containerEl.querySelector(btnId);
        btn?.addEventListener('click', async () => {
          const userAnswer = kind === 'writing' ? (wInput?.value || '') : (tInput?.value || '');
          const origText = btn.textContent;
          btn.disabled = true;
          btn.textContent = '⏳ AI 正在逐句批改...';

          try {
            const result = await gradeSubjective({
              type: kind,
              prompt: kind === 'writing' ? paper.part1_writing?.directions : paper.part4_translation?.directions,
              sourceText: kind === 'translation' ? paper.part4_translation?.sourceZh : '',
              userAnswer,
              reference:
                kind === 'writing'
                  ? paper.part1_writing?.sampleEssay
                  : paper.part4_translation?.referenceEn,
            });

            attempt.aiGrades[kind] = result;
            attempt.subjectiveScores[kind] = result.scoreRatio;
            persistSubjectiveUpdate();

            const mount = containerEl.querySelector(
              kind === 'writing' ? '#ai-writing-mount' : '#ai-translation-mount'
            );
            if (mount) mount.innerHTML = renderAiGradeBox(kind, result);
            showToast?.(`AI 批改完成！预估 ${result.estimatedPoints} 分，已自动计入 710 总分`, 'success', 3200);
          } catch (err) {
            const mount = containerEl.querySelector(
              kind === 'writing' ? '#ai-writing-mount' : '#ai-translation-mount'
            );
            const needKey = String(err.message || '').includes('API Key');
            if (mount) {
              mount.innerHTML = `
                <div class="analysis-box wrong-box" style="margin-top:12px;">
                  <div><strong>AI 批改失败：</strong>${escapeHtml(err.message || String(err))}</div>
                  ${
                    needKey
                      ? `<button type="button" class="btn btn-secondary btn-sm" style="margin-top:8px;" data-goto-settings="1">前往「设置」配置 AI API Key</button>`
                      : ''
                  }
                </div>
              `;
              mount.querySelector('[data-goto-settings]')?.addEventListener('click', () => navigate?.('settings'));
            }
            showToast?.(err.message || 'AI 批改失败', 'error', 3600);
          } finally {
            btn.disabled = false;
            btn.textContent = origText;
          }
        });
      };

      bindAiBtn('#btn-ai-writing', 'writing');
      bindAiBtn('#btn-ai-translation', 'translation');
    }

    // Attach open-mode word lookup popover to review body
    if (bodyEl) {
      detachPopover = attachWordPopover(bodyEl, {
        mode: 'open',
        paperId: paper.id,
        paperTitle: paper.title,
      });
    }
  }

  renderAll();

  return () => {
    destroyActiveTools();
  };
}
