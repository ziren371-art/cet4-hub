/**
 * Dual-mode CET-4 Audio Player:
 * - 'strict': iPad-safe user-gesture play, locks seeking & disables pause/replay once playing.
 * - 'free' | 'review': seek bar, play/pause, speed (0.75x/1.0x/1.25x/1.5x), -5s/+5s, A-B loop, section jump.
 */

let _audioStylesInjected = false;

function injectAudioStyles() {
  if (_audioStylesInjected || typeof document === 'undefined') return;
  _audioStylesInjected = true;
  const style = document.createElement('style');
  style.id = 'cet4-audio-player-styles';
  style.textContent = `
    .cet-ap {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 12px 14px;
      border-radius: var(--radius-md, 12px);
      background: var(--bg-surface, #ffffff);
      border: 1px solid var(--border-subtle, #e5e9f0);
    }
    .cet-ap-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .cet-ap-btn {
      min-height: var(--touch-target, 44px);
      min-width: var(--touch-target, 44px);
      padding: 0 12px;
      border-radius: var(--radius-sm, 8px);
      border: 1px solid var(--border-default, #d5dce6);
      background: var(--bg-surface-2, #f8fafc);
      color: var(--text-primary, #172030);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .cet-ap-btn:hover:not(:disabled) {
      background: var(--bg-surface-3, #eef2f6);
      border-color: var(--border-strong, #b4c0d0);
    }
    .cet-ap-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .cet-ap-btn.is-primary {
      background: var(--accent, #2453c4);
      color: var(--text-inverse, #ffffff);
      border-color: var(--accent, #2453c4);
    }
    .cet-ap-btn.is-primary:hover:not(:disabled) {
      background: var(--accent-hover, #1b41a1);
      border-color: var(--accent-hover, #1b41a1);
    }
    .cet-ap-btn.is-active {
      background: var(--accent-soft, #eaf0ff);
      border-color: var(--accent, #2453c4);
      color: var(--accent, #2453c4);
    }
    .cet-ap [hidden] {
      display: none !important;
    }
    .cet-ap-progress-wrap {
      flex: 0 0 auto;
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 140px;
    }
    .cet-ap-range {
      width: 100%;
      height: 8px;
      accent-color: var(--accent, #2453c4);
      cursor: pointer;
    }
    .cet-ap-range:disabled {
      cursor: not-allowed;
    }
    .cet-ap-time {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      color: var(--text-muted, #768499);
      font-family: var(--font-mono, monospace);
      font-variant-numeric: tabular-nums;
    }
    .cet-ap-strict-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--warning-soft, #fef5e7);
      border: 1px solid var(--warning-border, #f5d29c);
      color: var(--warning, #b45309);
    }
    .cet-ap-ab-badge {
      font-size: 12px;
      padding: 4px 8px;
      border-radius: 6px;
      background: var(--accent-soft, #eaf0ff);
      color: var(--accent, #2453c4);
      font-family: var(--font-mono, monospace);
      font-variant-numeric: tabular-nums;
    }
    .cet-ap-ranges {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      padding-top: 8px;
      border-top: 1px dashed var(--border-subtle, #e5e9f0);
    }
    .cet-ap-chip {
      min-height: 36px;
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px solid var(--border-default, #d5dce6);
      background: var(--bg-surface-2, #f8fafc);
      color: var(--text-secondary, #4a576c);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    .cet-ap-chip:hover {
      border-color: var(--accent, #2453c4);
      color: var(--accent, #2453c4);
      background: var(--accent-soft, #eaf0ff);
    }
    .cet-ap-error {
      font-size: 13px;
      color: var(--danger, #c81e1e);
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--danger-soft, #fdecec);
      border: 1px solid var(--danger-border, #f8b4b4);
    }
  `;
  document.head.appendChild(style);
}

export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function createAudioPlayer(
  containerEl,
  { src = '', mode = 'review', audioRanges = [], onEnded, onTimeUpdate } = {}
) {
  injectAudioStyles();
  const isStrict = mode === 'strict';
  const speeds = [0.75, 1.0, 1.25, 1.5];

  const audio = document.createElement('audio');
  audio.preload = 'metadata';
  audio.setAttribute('playsinline', '');
  audio.setAttribute('webkit-playsinline', '');
  if (src) {
    audio.src = src;
  }

  let hasStartedStrict = false;
  let hasFinishedStrict = false;
  let lastAllowedTime = 0;
  let loopA = null;
  let loopB = null;
  let rangeEndStop = null;
  let speedIdx = 1; // 1.0x
  let isSeeking = false;
  let destroyed = false;

  const wrapper = document.createElement('div');
  wrapper.className = 'audio-bar cet-ap';
  wrapper.setAttribute('data-no-dict', '1');

  const validRanges = Array.isArray(audioRanges)
    ? audioRanges.filter((r) => r && typeof r.start === 'number' && Number.isFinite(r.start))
    : [];

  if (isStrict) {
    wrapper.innerHTML = `
      <div class="cet-ap-row">
        <button type="button" class="cet-ap-btn is-primary" data-el="playBtn">▶ 开始播放听力（仅播一次）</button>
        <span class="cet-ap-strict-badge" data-el="strictStatus">🔒 仿真模考模式 · 不可暂停/拖动</span>
      </div>
      <div class="cet-ap-progress-wrap">
        <input type="range" class="cet-ap-range" data-el="seek" min="0" max="100" step="0.1" value="0" disabled />
        <div class="cet-ap-time">
          <span data-el="elapsed">已播 00:00</span>
          <span data-el="remaining">剩余 --:--</span>
        </div>
      </div>
      <div class="cet-ap-error" data-el="errBox" hidden></div>
    `;
  } else {
    wrapper.innerHTML = `
      <div class="cet-ap-row">
        <button type="button" class="cet-ap-btn is-primary" data-el="playBtn" aria-label="播放或暂停">▶ 播放</button>
        <button type="button" class="cet-ap-btn" data-el="back5" title="后退 5 秒">-5s</button>
        <button type="button" class="cet-ap-btn" data-el="fwd5" title="前进 5 秒">+5s</button>
        <button type="button" class="cet-ap-btn" data-el="speedBtn" title="切换倍速">1.0x</button>
        <button type="button" class="cet-ap-btn" data-el="setA" title="设定 A-B 复读起点">设 A</button>
        <button type="button" class="cet-ap-btn" data-el="setB" title="设定 A-B 复读终点">设 B</button>
        <button type="button" class="cet-ap-btn" data-el="clearAB" title="清除 A-B 复读" hidden>清除 A-B</button>
        <span class="cet-ap-ab-badge" data-el="abBadge" hidden></span>
      </div>
      <div class="cet-ap-progress-wrap">
        <input type="range" class="cet-ap-range" data-el="seek" min="0" max="100" step="0.1" value="0" />
        <div class="cet-ap-time">
          <span data-el="elapsed">00:00</span>
          <span data-el="remaining">00:00</span>
        </div>
      </div>
      ${
        validRanges.length
          ? `<div class="cet-ap-ranges" data-el="ranges">
              ${validRanges
                .map(
                  (r, i) =>
                    `<button type="button" class="cet-ap-chip" data-range-idx="${i}">${r.label || `段落 ${i + 1}`} (${formatTime(r.start)})</button>`
                )
                .join('')}
            </div>`
          : ''
      }
      <div class="cet-ap-error" data-el="errBox" hidden></div>
    `;
  }

  if (containerEl) {
    containerEl.innerHTML = '';
    containerEl.appendChild(wrapper);
  }

  const playBtn = wrapper.querySelector('[data-el="playBtn"]');
  const seekEl = wrapper.querySelector('[data-el="seek"]');
  const elapsedEl = wrapper.querySelector('[data-el="elapsed"]');
  const remainingEl = wrapper.querySelector('[data-el="remaining"]');
  const errBox = wrapper.querySelector('[data-el="errBox"]');
  const strictStatus = wrapper.querySelector('[data-el="strictStatus"]');
  const speedBtn = wrapper.querySelector('[data-el="speedBtn"]');
  const setABtn = wrapper.querySelector('[data-el="setA"]');
  const setBBtn = wrapper.querySelector('[data-el="setB"]');
  const clearABBtn = wrapper.querySelector('[data-el="clearAB"]');
  const abBadge = wrapper.querySelector('[data-el="abBadge"]');

  function showError(msg) {
    if (!errBox) return;
    errBox.textContent = msg;
    errBox.hidden = !msg;
  }

  if (!src) {
    showError('本套真题暂无可用听力音频文件。');
    if (playBtn) playBtn.disabled = true;
  }

  function updateABUI() {
    if (isStrict) return;
    if (setABtn) setABtn.classList.toggle('is-active', loopA !== null);
    if (setBBtn) setBBtn.classList.toggle('is-active', loopB !== null);
    if (clearABBtn) clearABBtn.hidden = loopA === null && loopB === null;
    if (abBadge) {
      if (loopA !== null && loopB !== null) {
        abBadge.textContent = `A-B 复读 ${formatTime(loopA)} - ${formatTime(loopB)}`;
        abBadge.hidden = false;
      } else if (loopA !== null) {
        abBadge.textContent = `A 点: ${formatTime(loopA)}（请点「设 B」）`;
        abBadge.hidden = false;
      } else {
        abBadge.hidden = true;
      }
    }
  }

  function syncTimeUI() {
    if (destroyed) return;
    const cur = audio.currentTime || 0;
    const dur = Number.isFinite(audio.duration) ? audio.duration : 0;

    if (!isSeeking && seekEl) {
      seekEl.max = dur > 0 ? String(dur) : '100';
      seekEl.value = String(cur);
    }

    if (isStrict) {
      if (elapsedEl) elapsedEl.textContent = `已播 ${formatTime(cur)}`;
      if (remainingEl) {
        remainingEl.textContent = dur > 0 ? `剩余 ${formatTime(Math.max(0, dur - cur))}` : '总时长加载中...';
      }
    } else {
      if (elapsedEl) elapsedEl.textContent = formatTime(cur);
      if (remainingEl) remainingEl.textContent = dur > 0 ? formatTime(dur) : '--:--';
    }
  }

  function syncPlayBtnUI() {
    if (!playBtn) return;
    if (isStrict) {
      if (hasFinishedStrict) {
        playBtn.textContent = '✓ 听力播放完毕';
        playBtn.disabled = true;
        if (strictStatus) strictStatus.textContent = '仿真模式禁止重播';
      } else if (hasStartedStrict) {
        playBtn.textContent = '🔊 播音进行中...';
        playBtn.disabled = true;
        if (strictStatus) strictStatus.textContent = '🔴 仿真播音中（已锁定暂停与拖动）';
      } else {
        playBtn.textContent = '▶ 开始播放听力（仅播一次）';
        playBtn.disabled = !src;
      }
    } else {
      playBtn.textContent = audio.paused ? '▶ 播放' : '⏸ 暂停';
    }
  }

  // Audio event bindings
  const onLoadedMetadata = () => {
    showError('');
    syncTimeUI();
  };

  const onTimeUpdateEv = () => {
    const cur = audio.currentTime || 0;
    if (isStrict) {
      if (cur > lastAllowedTime) lastAllowedTime = cur;
    } else {
      // A-B loop check
      if (loopA !== null && loopB !== null && cur >= loopB) {
        audio.currentTime = loopA;
        if (audio.paused) audio.play().catch(() => {});
      }
      // Single playRange stop check
      if (rangeEndStop !== null && cur >= rangeEndStop) {
        rangeEndStop = null;
        audio.pause();
      }
    }
    syncTimeUI();
    if (typeof onTimeUpdate === 'function') {
      onTimeUpdate(cur, audio.duration || 0);
    }
  };

  const onSeekingEv = () => {
    if (isStrict && hasStartedStrict && Math.abs(audio.currentTime - lastAllowedTime) > 1.5) {
      audio.currentTime = lastAllowedTime;
    }
  };

  const onPlayEv = () => {
    if (isStrict) hasStartedStrict = true;
    syncPlayBtnUI();
  };

  const onPauseEv = () => {
    if (isStrict && hasStartedStrict && !hasFinishedStrict && !destroyed && !audio.ended) {
      // Prevent accidental pause in strict mode unless tab was destroyed
      syncPlayBtnUI();
      return;
    }
    syncPlayBtnUI();
  };

  const onEndedEv = () => {
    if (isStrict) {
      hasFinishedStrict = true;
    }
    rangeEndStop = null;
    syncPlayBtnUI();
    syncTimeUI();
    if (typeof onEnded === 'function') onEnded();
  };

  const onErrorEv = () => {
    showError('音频加载失败，请确认音频文件存在或稍后重试。');
  };

  audio.addEventListener('loadedmetadata', onLoadedMetadata);
  audio.addEventListener('timeupdate', onTimeUpdateEv);
  audio.addEventListener('seeking', onSeekingEv);
  audio.addEventListener('play', onPlayEv);
  audio.addEventListener('pause', onPauseEv);
  audio.addEventListener('ended', onEndedEv);
  audio.addEventListener('error', onErrorEv);

  // Control interactions
  playBtn?.addEventListener('click', () => {
    if (!src) return;
    if (isStrict) {
      if (hasStartedStrict || hasFinishedStrict) return;
      hasStartedStrict = true;
      syncPlayBtnUI();
      audio.play().catch((err) => {
        hasStartedStrict = false;
        syncPlayBtnUI();
        showError(`浏览器阻止了自动播放或音频无法播放：${err.message || err}`);
      });
    } else {
      if (audio.paused) {
        audio.play().catch((err) => showError(`无法播放音频：${err.message || err}`));
      } else {
        rangeEndStop = null;
        audio.pause();
      }
    }
  });

  if (!isStrict) {
    wrapper.querySelector('[data-el="back5"]')?.addEventListener('click', () => {
      audio.currentTime = Math.max(0, (audio.currentTime || 0) - 5);
      syncTimeUI();
    });
    wrapper.querySelector('[data-el="fwd5"]')?.addEventListener('click', () => {
      const dur = Number.isFinite(audio.duration) ? audio.duration : (audio.currentTime || 0) + 5;
      audio.currentTime = Math.min(dur, (audio.currentTime || 0) + 5);
      syncTimeUI();
    });
    speedBtn?.addEventListener('click', () => {
      speedIdx = (speedIdx + 1) % speeds.length;
      const rate = speeds[speedIdx];
      audio.playbackRate = rate;
      speedBtn.textContent = `${rate.toFixed(rate % 1 === 0 ? 1 : 2).replace(/0$/, '')}x`;
    });
    setABtn?.addEventListener('click', () => {
      loopA = audio.currentTime || 0;
      if (loopB !== null && loopB <= loopA) loopB = null;
      rangeEndStop = null;
      updateABUI();
    });
    setBBtn?.addEventListener('click', () => {
      const cur = audio.currentTime || 0;
      if (loopA === null) {
        loopA = Math.max(0, cur - 5);
      }
      if (cur > loopA + 0.5) {
        loopB = cur;
        audio.currentTime = loopA;
        audio.play().catch(() => {});
      }
      rangeEndStop = null;
      updateABUI();
    });
    clearABBtn?.addEventListener('click', () => {
      loopA = null;
      loopB = null;
      updateABUI();
    });

    seekEl?.addEventListener('input', () => {
      isSeeking = true;
      if (elapsedEl) elapsedEl.textContent = formatTime(Number(seekEl.value));
    });
    seekEl?.addEventListener('change', () => {
      audio.currentTime = Number(seekEl.value) || 0;
      isSeeking = false;
      rangeEndStop = null;
      syncTimeUI();
    });

    wrapper.querySelector('[data-el="ranges"]')?.addEventListener('click', (e) => {
      const chip = e.target.closest?.('[data-range-idx]');
      if (!chip) return;
      const idx = Number(chip.dataset.rangeIdx);
      const item = validRanges[idx];
      if (!item) return;
      if (typeof item.end === 'number' && item.end > item.start) {
        controller.playRange(item.start, item.end);
      } else {
        controller.seekTo(item.start);
      }
    });
  }

  const controller = {
    play() {
      if (!src) return Promise.resolve();
      if (isStrict && hasFinishedStrict) return Promise.resolve();
      return audio.play().catch((err) => {
        showError(`播放失败：${err.message || err}`);
      });
    },
    pause() {
      if (isStrict && hasStartedStrict && !destroyed) return;
      rangeEndStop = null;
      audio.pause();
    },
    seekTo(sec) {
      if (isStrict) return;
      if (!Number.isFinite(sec) || sec < 0) return;
      rangeEndStop = null;
      const applySeek = () => {
        audio.currentTime = sec;
        syncTimeUI();
        audio.play().catch(() => {});
      };
      if (audio.readyState >= 1) {
        applySeek();
      } else {
        audio.addEventListener('loadedmetadata', applySeek, { once: true });
        audio.load();
      }
    },
    playRange(start, end) {
      if (isStrict) return;
      if (!Number.isFinite(start) || start < 0) return;
      rangeEndStop = Number.isFinite(end) && end > start ? end : null;
      const apply = () => {
        audio.currentTime = start;
        syncTimeUI();
        audio.play().catch(() => {});
      };
      if (audio.readyState >= 1) {
        apply();
      } else {
        audio.addEventListener('loadedmetadata', apply, { once: true });
        audio.load();
      }
    },
    destroy() {
      destroyed = true;
      audio.pause();
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('timeupdate', onTimeUpdateEv);
      audio.removeEventListener('seeking', onSeekingEv);
      audio.removeEventListener('play', onPlayEv);
      audio.removeEventListener('pause', onPauseEv);
      audio.removeEventListener('ended', onEndedEv);
      audio.removeEventListener('error', onErrorEv);
      audio.removeAttribute('src');
      audio.load();
      wrapper.remove();
    },
  };

  syncPlayBtnUI();
  syncTimeUI();
  return controller;
}
