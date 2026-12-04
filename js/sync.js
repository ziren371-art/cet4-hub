/**
 * Optional GitHub Gist bidirectional sync for CET-4 Hub (PC <-> iPad).
 * Token stays strictly in localStorage and is never included in synced gist content.
 */

import {
  exportBackupJson,
  getSettings,
  importBackupJson,
  updateSettings,
} from './store.js';

const GIST_API_BASE = 'https://api.github.com/gists';
const GIST_FILENAME = 'cet4-hub-sync.json';
const GIST_DESCRIPTION = 'CET-4 Hub 学习进度与错题生词云同步（自动脱敏，不含密钥）';

function getAuthHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function parseGitHubError(res) {
  let detail = '';
  try {
    const body = await res.json();
    detail = body?.message || '';
  } catch {
    // ignore
  }
  if (res.status === 401) {
    return 'GitHub Token 无效或已过期，请检查 Personal Access Token（需包含 gist 权限）。';
  }
  if (res.status === 403) {
    return `GitHub API 拒绝访问（403）${detail ? `：${detail}` : '，请确认 Token 拥有 gist 读写权限。'}`;
  }
  if (res.status === 404) {
    return '未找到指定的 Gist（404），请检查 Gist ID 或留空后重新推送创建。';
  }
  return `GitHub Gist 请求失败（HTTP ${res.status}）${detail ? `：${detail}` : ''}`;
}

async function discoverExistingGistId(token) {
  const res = await fetch(`${GIST_API_BASE}?per_page=30`, {
    method: 'GET',
    headers: getAuthHeaders(token),
  });
  if (!res.ok) {
    throw new Error(await parseGitHubError(res));
  }
  const list = await res.json();
  if (!Array.isArray(list)) return '';
  const match = list.find((g) => g?.files && Object.prototype.hasOwnProperty.call(g.files, GIST_FILENAME));
  return match?.id || '';
}

async function createGist(token, content) {
  const res = await fetch(GIST_API_BASE, {
    method: 'POST',
    headers: getAuthHeaders(token),
    body: JSON.stringify({
      description: GIST_DESCRIPTION,
      public: false,
      files: {
        [GIST_FILENAME]: { content },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(await parseGitHubError(res));
  }
  return res.json();
}

export async function pushToGist() {
  const { gistToken, gistId } = getSettings();
  const token = (gistToken || '').trim();
  if (!token) {
    throw new Error('请先填写 GitHub Personal Access Token（需勾选 gist 权限）。');
  }

  const content = exportBackupJson(); // Sanitized: strips aiKey & gistToken
  let data;
  let action = 'updated';
  let targetId = (gistId || '').trim();

  try {
    if (targetId) {
      const res = await fetch(`${GIST_API_BASE}/${encodeURIComponent(targetId)}`, {
        method: 'PATCH',
        headers: getAuthHeaders(token),
        body: JSON.stringify({
          description: GIST_DESCRIPTION,
          files: {
            [GIST_FILENAME]: { content },
          },
        }),
      });
      if (res.status === 404) {
        data = await createGist(token, content);
        action = 'created';
      } else if (!res.ok) {
        throw new Error(await parseGitHubError(res));
      } else {
        data = await res.json();
      }
    } else {
      // Check if user already has a cet4-hub gist to avoid duplicates
      const existingId = await discoverExistingGistId(token).catch(() => '');
      if (existingId) {
        const res = await fetch(`${GIST_API_BASE}/${encodeURIComponent(existingId)}`, {
          method: 'PATCH',
          headers: getAuthHeaders(token),
          body: JSON.stringify({
            description: GIST_DESCRIPTION,
            files: {
              [GIST_FILENAME]: { content },
            },
          }),
        });
        if (!res.ok) throw new Error(await parseGitHubError(res));
        data = await res.json();
      } else {
        data = await createGist(token, content);
        action = 'created';
      }
    }
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error('网络请求失败，请检查网络连接是否可访问 api.github.com。');
    }
    throw err;
  }

  const syncedAt = new Date().toISOString();
  updateSettings({
    gistId: data.id || targetId,
    lastSyncAt: syncedAt,
  });

  return {
    gistId: data.id || targetId,
    url: data.html_url || '',
    syncedAt,
    action,
  };
}

export async function pullFromGist({ overwrite = false } = {}) {
  const { gistToken, gistId } = getSettings();
  const token = (gistToken || '').trim();
  if (!token) {
    throw new Error('请先填写 GitHub Personal Access Token（需勾选 gist 权限）。');
  }

  let targetId = (gistId || '').trim();
  try {
    if (!targetId) {
      targetId = await discoverExistingGistId(token);
      if (!targetId) {
        throw new Error('云端尚未发现 CET-4 Hub 同步 Gist，请先在已有数据的设备上执行「推送到云端」。');
      }
    }

    const res = await fetch(`${GIST_API_BASE}/${encodeURIComponent(targetId)}`, {
      method: 'GET',
      headers: getAuthHeaders(token),
    });
    if (!res.ok) {
      throw new Error(await parseGitHubError(res));
    }
    const data = await res.json();
    const fileObj = data?.files?.[GIST_FILENAME] || Object.values(data?.files || {})[0];
    if (!fileObj) {
      throw new Error(`该 Gist 中未找到 ${GIST_FILENAME} 数据文件。`);
    }

    let rawContent = fileObj.content || '';
    if (fileObj.truncated && fileObj.raw_url) {
      const rawRes = await fetch(fileObj.raw_url);
      if (!rawRes.ok) throw new Error('拉取完整 Gist 文件内容失败。');
      rawContent = await rawRes.text();
    }

    const result = importBackupJson(rawContent, { overwrite });
    const syncedAt = new Date().toISOString();
    updateSettings({
      gistId: data.id || targetId,
      lastSyncAt: syncedAt,
    });

    return {
      gistId: data.id || targetId,
      url: data.html_url || '',
      syncedAt,
      summary: result.summary,
    };
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error('网络请求失败，请检查网络连接是否可访问 api.github.com。');
    }
    throw err;
  }
}

export async function syncWithGist() {
  const { gistToken, gistId } = getSettings();
  const token = (gistToken || '').trim();
  if (!token) {
    throw new Error('请先填写 GitHub Personal Access Token（需勾选 gist 权限）。');
  }

  let targetId = (gistId || '').trim();
  if (!targetId) {
    targetId = await discoverExistingGistId(token).catch(() => '');
    if (targetId) {
      updateSettings({ gistId: targetId });
    }
  }

  let pullResult = null;
  if (targetId) {
    try {
      pullResult = await pullFromGist({ overwrite: false });
    } catch (err) {
      // If gist was deleted remotely (404), continue to push fresh gist
      if (!String(err.message).includes('404')) {
        throw err;
      }
      updateSettings({ gistId: '' });
    }
  }

  const pushResult = await pushToGist();
  return {
    gistId: pushResult.gistId,
    url: pushResult.url,
    syncedAt: pushResult.syncedAt,
    pulled: Boolean(pullResult),
    summary: pullResult?.summary || null,
  };
}
