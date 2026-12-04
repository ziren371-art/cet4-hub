/**
 * Settings, BYOK AI Grader, GitHub Gist Sync & Data Backup View (js/views/settings.js)
 */

import {
  clearAllStudyData,
  exportBackupJson,
  getSettings,
  importBackupJson,
  loadState,
  updateSettings,
} from '../store.js';
import { AI_PRESETS } from '../ai-grader.js';
import { pullFromGist, pushToGist, syncWithGist } from '../sync.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatSyncTime(iso) {
  if (!iso) return '尚未同步';
  try {
    return new Date(iso).toLocaleString('zh-CN');
  } catch {
    return iso;
  }
}

export function renderSettingsView(containerEl, ctx = {}) {
  const { onThemeChange, onFontSizeChange, showToast, refreshHeader } = ctx;

  function render() {
    const state = loadState();
    const settings = getSettings();
    const theme = document.documentElement.dataset.theme || state.theme || 'light';
    const fontSize = document.documentElement.dataset.fontSize || state.fontSize || 'md';

    const historyCount = (state.history || []).length;
    const mistakeCount = Object.keys(state.mistakes || {}).length;
    const bookmarkCount = Object.keys(state.bookmarks || {}).length;
    const vocabCount = (state.vocab || []).length;

    containerEl.innerHTML = `
      <div class="page-container narrow stack-lg">
        <div class="page-header">
          <div>
            <h1 class="page-title">偏好设置与数据同步</h1>
            <p class="page-subtitle">外观阅读体验、可选 AI 主观题批改、PC ↔ iPad 云同步与本地备份管理。</p>
          </div>
        </div>

        <!-- 1. Theme & Typography -->
        <section class="card stack">
          <div class="card-header" style="margin-bottom:0;">
            <h2 class="card-title">🎨 阅读主题与字号</h2>
          </div>

          <div>
            <div class="form-label" style="margin-bottom:8px;">配色主题（护眼适配 2 小时连续刷题）</div>
            <div class="grid-3">
              ${[
                { id: 'light', icon: '☀️', title: '清雅浅色', desc: '经典学术纸面，日间清晰锐利' },
                { id: 'sepia', icon: '📜', title: '护眼暖纸', desc: '柔和暖黄底色，大幅减轻阅读疲劳' },
                { id: 'dark', icon: '🌙', title: '深邃深色', desc: '低眩光深灰蓝，夜间刷题不刺眼' },
              ]
                .map(
                  (t) => `
                    <button type="button" class="mode-option ${theme === t.id ? 'selected' : ''}" data-set-theme="${t.id}">
                      <div class="row" style="font-weight:700;"><span>${t.icon}</span><span>${t.title}</span></div>
                      <div class="text-secondary" style="font-size:0.82rem;">${t.desc}</div>
                    </button>
                  `
                )
                .join('')}
            </div>
          </div>

          <div>
            <div class="form-label" style="margin-bottom:8px;">英文阅读字号</div>
            <div class="row-wrap">
              ${[
                { id: 'sm', label: '小 (15px)' },
                { id: 'md', label: '中 · 默认 (17px)' },
                { id: 'lg', label: '大 (19px)' },
                { id: 'xl', label: '特大 (21.5px)' },
              ]
                .map(
                  (f) => `
                    <button type="button" class="btn ${fontSize === f.id ? 'btn-primary' : 'btn-ghost'}" data-set-font="${f.id}">
                      ${f.label}
                    </button>
                  `
                )
                .join('')}
            </div>
            <div class="passage-body" style="margin-top:12px; padding:12px 14px; border-radius:var(--radius-sm); background:var(--bg-paper); border:1px solid var(--border-subtle);">
              Preview: Consistent reading practice builds speed, vocabulary depth, and confidence for CET-4 passages.
            </div>
          </div>
        </section>

        <!-- 2. BYOK AI Grader Config -->
        <section class="card stack">
          <div class="card-header" style="margin-bottom:0;">
            <h2 class="card-title">✨ AI 作文与翻译智能批改（BYOK 可选）</h2>
            <span class="badge badge-success">仅本地保存</span>
          </div>
          <div class="analysis-box" style="margin-top:0;">
            🔒 <strong>本地安全边界：</strong>你的 API Key 仅保存在当前浏览器 <code>localStorage</code>，由浏览器直连你指定的模型接口，绝不经过第三方中转，也<strong>绝不会</strong>包含在导出的 JSON 备份或 GitHub Gist 同步数据中。
          </div>

          <div>
            <div class="form-label" style="margin-bottom:8px;">一键填入常用接口模板：</div>
            <div class="row-wrap">
              ${Object.entries(AI_PRESETS)
                .map(
                  ([key, preset]) =>
                    `<button type="button" class="btn btn-secondary btn-sm" data-ai-preset="${key}">${escapeHtml(preset.label)}</button>`
                )
                .join('')}
            </div>
          </div>

          <form class="stack-sm" id="set-ai-form">
            <div class="form-group">
              <label class="form-label" for="set-ai-endpoint">API Endpoint（支持 OpenAI 兼容格式或 Gemini generateContent）</label>
              <input
                type="url"
                class="input"
                id="set-ai-endpoint"
                value="${escapeHtml(settings.aiEndpoint)}"
                placeholder="https://api.deepseek.com/v1/chat/completions"
              />
            </div>
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="set-ai-model">模型名称 (Model)</label>
                <input
                  type="text"
                  class="input"
                  id="set-ai-model"
                  value="${escapeHtml(settings.aiModel)}"
                  placeholder="deepseek-chat / gpt-4o-mini / gemini-2.0-flash"
                />
              </div>
              <div class="form-group">
                <label class="form-label" for="set-ai-key">API Key（本地加密留存）</label>
                <div class="row" style="gap:6px;">
                  <input
                    type="password"
                    class="input"
                    id="set-ai-key"
                    value="${escapeHtml(settings.aiKey)}"
                    placeholder="sk-..."
                    autocomplete="off"
                  />
                  <button type="button" class="btn btn-ghost btn-sm" data-toggle-pw="set-ai-key">显示</button>
                </div>
              </div>
            </div>
            <div class="row-between" style="margin-top:6px;">
              <span class="text-muted" style="font-size:0.82rem;">配置后即可在交卷复盘页一键批改作文与翻译并估分。</span>
              <button type="submit" class="btn btn-primary">保存 AI 配置</button>
            </div>
          </form>
        </section>

        <!-- 3. GitHub Gist Cloud Sync -->
        <section class="card stack">
          <div class="card-header" style="margin-bottom:0;">
            <h2 class="card-title">☁️ GitHub Gist 跨端云同步（PC ↔ iPad）</h2>
            <span class="tag">上次同步：${escapeHtml(formatSyncTime(settings.lastSyncAt))}</span>
          </div>
          <p class="text-secondary" style="margin:0; font-size:0.9rem;">
            在 GitHub → Settings → Developer settings → Personal access tokens (Tokens classic) 中创建一个仅勾选 <code>gist</code> 权限的 Token，在 PC 与 iPad 上填入同一 Token 即可通过私密 Gist 自动同步刷题记录、错题与生词本（自动脱敏，不上传任何密钥）。
          </p>

          <form class="stack-sm" id="set-gist-form">
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="set-gist-token">GitHub Personal Access Token (gist 权限)</label>
                <div class="row" style="gap:6px;">
                  <input
                    type="password"
                    class="input"
                    id="set-gist-token"
                    value="${escapeHtml(settings.gistToken)}"
                    placeholder="ghp_..."
                    autocomplete="off"
                  />
                  <button type="button" class="btn btn-ghost btn-sm" data-toggle-pw="set-gist-token">显示</button>
                </div>
              </div>
              <div class="form-group">
                <label class="form-label" for="set-gist-id">Gist ID（首次推送自动创建，换设备留空可自动发现）</label>
                <input
                  type="text"
                  class="input"
                  id="set-gist-id"
                  value="${escapeHtml(settings.gistId)}"
                  placeholder="留空自动创建或匹配已有同步 Gist"
                />
              </div>
            </div>

            <div class="row-wrap" style="margin-top:8px;">
              <button type="submit" class="btn btn-secondary">保存 Token</button>
              <button type="button" class="btn btn-primary" id="btn-gist-sync">🔄 双向智能同步</button>
              <button type="button" class="btn btn-ghost" id="btn-gist-push">⬆️ 仅推送到云端</button>
              <button type="button" class="btn btn-ghost" id="btn-gist-pull">⬇️ 仅从云端拉取合并</button>
            </div>
            <div id="gist-sync-status" class="text-secondary" style="font-size:0.86rem;"></div>
          </form>
        </section>

        <!-- 4. Local Backup Export / Import / Clear -->
        <section class="card stack">
          <div class="card-header" style="margin-bottom:0;">
            <h2 class="card-title">💾 本地数据备份与管理</h2>
          </div>

          <div class="stat-grid">
            <div class="stat-card">
              <span class="stat-label">交卷记录</span>
              <span class="stat-value">${historyCount}</span>
            </div>
            <div class="stat-card">
              <span class="stat-label">错题本</span>
              <span class="stat-value">${mistakeCount}</span>
            </div>
            <div class="stat-card">
              <span class="stat-label">疑难收藏</span>
              <span class="stat-value">${bookmarkCount}</span>
            </div>
            <div class="stat-card">
              <span class="stat-label">生词本</span>
              <span class="stat-value">${vocabCount}</span>
            </div>
          </div>

          <div class="row-wrap">
            <button type="button" class="btn btn-primary" id="btn-export-json">📥 导出 JSON 备份（自动脱敏不含密钥）</button>
            <label class="btn btn-secondary" style="cursor:pointer;">
              📤 导入 JSON 备份（合并恢复）
              <input type="file" id="input-import-json" accept=".json,application/json" style="display:none;" />
            </label>
            <button type="button" class="btn btn-danger" id="btn-clear-data">🗑️ 清空所有学习数据</button>
          </div>
          <p class="text-muted" style="margin:0; font-size:0.82rem;">
            导出文件已自动剔除 AI API Key 与 GitHub Gist Token，可安全通过微信/隔空投送在电脑与 iPad 间传阅恢复。
          </p>
        </section>
      </div>
    `;

    bindEvents();
  }

  function saveGistInputsFromForm() {
    const token = containerEl.querySelector('#set-gist-token')?.value.trim() || '';
    const gistId = containerEl.querySelector('#set-gist-id')?.value.trim() || '';
    updateSettings({ gistToken: token, gistId });
  }

  function bindEvents() {
    // Theme
    containerEl.querySelectorAll('[data-set-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTheme = btn.dataset.setTheme;
        if (typeof onThemeChange === 'function') onThemeChange(nextTheme);
        else {
          document.documentElement.dataset.theme = nextTheme;
          updateSettings({ theme: nextTheme });
        }
        render();
      });
    });

    // Font size
    containerEl.querySelectorAll('[data-set-font]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSize = btn.dataset.setFont;
        if (typeof onFontSizeChange === 'function') onFontSizeChange(nextSize);
        else {
          document.documentElement.dataset.fontSize = nextSize;
          updateSettings({ fontSize: nextSize });
        }
        render();
      });
    });

    // Show/hide password fields
    containerEl.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const inp = containerEl.querySelector(`#${btn.dataset.togglePw}`);
        if (!inp) return;
        const isPw = inp.type === 'password';
        inp.type = isPw ? 'text' : 'password';
        btn.textContent = isPw ? '隐藏' : '显示';
      });
    });

    // AI presets
    containerEl.querySelectorAll('[data-ai-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = AI_PRESETS[btn.dataset.aiPreset];
        if (!preset) return;
        const epEl = containerEl.querySelector('#set-ai-endpoint');
        const modEl = containerEl.querySelector('#set-ai-model');
        if (epEl) epEl.value = preset.endpoint;
        if (modEl) modEl.value = preset.model;
        showToast?.(`已填入 ${preset.label} 模板，请填写 API Key 后点击保存`, 'info', 2200);
      });
    });

    // Save AI config
    containerEl.querySelector('#set-ai-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      updateSettings({
        aiEndpoint: containerEl.querySelector('#set-ai-endpoint')?.value.trim() || '',
        aiModel: containerEl.querySelector('#set-ai-model')?.value.trim() || '',
        aiKey: containerEl.querySelector('#set-ai-key')?.value.trim() || '',
      });
      showToast?.('AI 批改配置已保存到本地浏览器', 'success', 2000);
    });

    // Save Gist config
    containerEl.querySelector('#set-gist-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      saveGistInputsFromForm();
      showToast?.('GitHub Gist 配置已保存', 'success', 1800);
    });

    // Gist sync operations
    const runGistAction = async (btnId, label, fn) => {
      const btn = containerEl.querySelector(btnId);
      const statusEl = containerEl.querySelector('#gist-sync-status');
      saveGistInputsFromForm();
      const orig = btn?.textContent || '';
      if (btn) {
        btn.disabled = true;
        btn.textContent = `⏳ 正在${label}...`;
      }
      if (statusEl) statusEl.textContent = `正在连接 GitHub Gist 执行${label}...`;

      try {
        const res = await fn();
        showToast?.(`${label}成功！`, 'success', 2600);
        refreshHeader?.();
        render();
        const nextStatus = containerEl.querySelector('#gist-sync-status');
        if (nextStatus && res?.gistId) {
          nextStatus.innerHTML = `✅ ${escapeHtml(label)}完成 · Gist ID: <code>${escapeHtml(res.gistId)}</code>`;
        }
      } catch (err) {
        if (statusEl) {
          statusEl.innerHTML = `<span class="text-danger">❌ ${escapeHtml(err.message || String(err))}</span>`;
        }
        showToast?.(err.message || `${label}失败`, 'error', 3500);
      } finally {
        if (btn && btn.isConnected) {
          btn.disabled = false;
          btn.textContent = orig;
        }
      }
    };

    containerEl.querySelector('#btn-gist-sync')?.addEventListener('click', () =>
      runGistAction('#btn-gist-sync', '双向同步', syncWithGist)
    );
    containerEl.querySelector('#btn-gist-push')?.addEventListener('click', () =>
      runGistAction('#btn-gist-push', '推送到云端', pushToGist)
    );
    containerEl.querySelector('#btn-gist-pull')?.addEventListener('click', () =>
      runGistAction('#btn-gist-pull', '从云端拉取合并', () => pullFromGist({ overwrite: false }))
    );

    // Export JSON backup
    containerEl.querySelector('#btn-export-json')?.addEventListener('click', () => {
      try {
        const jsonStr = exportBackupJson();
        const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const dateTag = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `cet4-hub-backup-${dateTag}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast?.('已导出脱敏学习备份 JSON（不含密钥）', 'success', 2400);
      } catch (err) {
        showToast?.(`导出失败：${err.message}`, 'error', 3000);
      }
    });

    // Import JSON backup
    containerEl.querySelector('#input-import-json')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const res = importBackupJson(text, { overwrite: false });
        showToast?.(
          `备份导入成功！当前共 ${res.summary.historyCount} 条交卷记录、${res.summary.mistakesCount} 道错题、${res.summary.vocabCount} 个生词`,
          'success',
          3200
        );
        refreshHeader?.();
        render();
      } catch (err) {
        showToast?.(`导入失败：${err.message}`, 'error', 3500);
      } finally {
        e.target.value = '';
      }
    });

    // Clear data with confirm
    containerEl.querySelector('#btn-clear-data')?.addEventListener('click', () => {
      const ok = window.confirm(
        '确定要清空所有刷题历史、草稿、错题本、疑难收藏和生词本吗？\n（你的主题偏好与本地 API Key / Gist Token 将保留，建议先导出 JSON 备份）'
      );
      if (!ok) return;
      clearAllStudyData({ keepSettings: true });
      showToast?.('已清空学习记录数据', 'info', 2400);
      refreshHeader?.();
      render();
    });
  }

  render();
  return () => {};
}
