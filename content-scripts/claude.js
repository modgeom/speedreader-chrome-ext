// content-scripts/claude.js — Network interception edition
// No DOM scraping. Reads directly from Claude's SSE stream via injected interceptor.

(function () {
  'use strict';

  // ─── INJECT INTERCEPTOR INTO PAGE CONTEXT ────────────────────────────────
  // Content scripts run in isolated world — we need a page-context script
  // to patch window.fetch. We inject it via a <script> tag at document_start.
  function injectInterceptor() {
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('content-scripts/interceptor.js');
    (document.head || document.documentElement).appendChild(script);
    script.onload = () => script.remove();
  }

  // ─── LAYOUT PUSH ─────────────────────────────────────────────────────────
  function pushLayout(width) {
    document.body.style.transition = 'padding-right 0.2s ease';
    document.body.style.paddingRight = width + 'px';
  }
  function resetLayout() {
    document.body.style.paddingRight = '';
  }

  // ─── ENGINE ──────────────────────────────────────────────────────────────
  const sr = {
    wordQueue: [],
    wpm: 300,
    panelEl: null,
    intervalId: null,
    isPlaying: false,
    currentIndex: 0,
    panelWidth: 340,
    panelVisible: false,
    isResizing: false,
    streamBuffer: [],
    fullText: '',

    init() {
      this.injectStyles();
      this.injectPanel();
      this.listenToStream();

      // Load persisted settings
      chrome.storage.local.get(['wpm', 'panelWidth'], (result) => {
        if (result.wpm) {
          this.wpm = result.wpm;
          const el = document.getElementById('sr-wpm-val');
          if (el) el.textContent = this.wpm + ' wpm';
        }
        if (result.panelWidth) {
          this.panelWidth = result.panelWidth;
          if (this.panelEl) this.panelEl.style.width = result.panelWidth + 'px';
        }
      });

      chrome.runtime.onMessage.addListener((msg) => {
        if (msg.type === 'SR_TOGGLE_PANEL') {
          if (!document.getElementById('sr-panel')) this.injectPanel();
          this.panelVisible ? this.hidePanel() : this.showPanel();
        }
      });

      console.log('[SpeedReader] initialized (network mode)');
    },

    listenToStream() {
      // Listen for events dispatched by the page-context interceptor
      window.addEventListener('SR_STREAM_START', () => {
        console.log('[SR] stream started');
        this.fullText = '';
        this.streamBuffer = [];
        this.wordQueue = [];
        this.currentIndex = 0;
        this.stop();

        const dot = document.getElementById('sr-stream-dot');
        const idle = document.getElementById('sr-word-idle');
        const wrap = document.getElementById('sr-word-wrap');
        if (dot) dot.classList.add('active');
        if (idle) idle.style.display = 'none';
        if (wrap) wrap.style.display = 'flex';
        this.setStatus('streaming...');
      });

      window.addEventListener('SR_TOKEN', (e) => {
        const text = e.detail?.text;
        if (!text) return;
        this.fullText += text;

        // Split incoming text into words, queue complete ones
        // A word is complete if followed by whitespace
        const chunk = text;
        const words = chunk.split(/(\s+)/);

        for (let i = 0; i < words.length; i++) {
          const part = words[i];
          if (!part) continue;
          if (/^\s+$/.test(part)) {
            // This is whitespace — means the previous word token was complete
            // The word was already pushed in the previous iteration
            continue;
          }
          // It's a word token — only queue if followed by whitespace in this chunk
          // or if it's not the last piece (meaning more tokens will come)
          if (i < words.length - 1) {
            // Not the last token — definitely complete
            if (part.trim()) this.streamBuffer.push(part.trim());
          }
          // Last token might be mid-word — hold it, will be completed next event
        }

        if (!this.isPlaying && this.streamBuffer.length > 0) {
          this.startStreaming();
        }
      });

      window.addEventListener('SR_STREAM_END', () => {
        console.log('[SR] stream ended, total text:', this.fullText.length, 'chars');
        // Flush any remaining words from fullText that weren't queued
        const allWords = this.fullText.trim().split(/\s+/).filter(Boolean);
        const remaining = allWords.slice(this.wordQueue.length + this.streamBuffer.length + this.currentIndex);
        if (remaining.length) this.streamBuffer.push(...remaining);

        const dot = document.getElementById('sr-stream-dot');
        if (dot) dot.classList.remove('active');
        this.wordQueue = allWords;
        this.setStatus(allWords.length + ' words · ' + this.wpm + ' wpm');
      });
    },

    injectStyles() {
      const style = document.createElement('style');
      style.textContent = `
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;700&display=swap');

        #sr-panel {
          position: fixed; top: 0; right: 0;
          width: 340px; height: 100vh;
          background: #0d0d0d;
          border-left: 1px solid #1f1f1f;
          z-index: 2147483647;
          display: none; flex-direction: column;
          font-family: 'JetBrains Mono', 'Courier New', monospace;
          overflow: hidden;
        }
        #sr-panel.visible { display: flex; }

        #sr-resize-handle {
          position: absolute; left: 0; top: 0;
          width: 4px; height: 100%;
          cursor: ew-resize; z-index: 10;
          background: transparent; transition: background 0.2s;
        }
        #sr-resize-handle:hover, #sr-resize-handle.active { background: #ff6b35; }

        #sr-header {
          display: flex; align-items: center;
          justify-content: space-between;
          padding: 14px 16px 12px;
          border-bottom: 1px solid #1a1a1a; flex-shrink: 0;
        }
        #sr-title {
          font-size: 11px; font-weight: 700;
          letter-spacing: 0.12em; color: #ff6b35; text-transform: uppercase;
        }
        #sr-close-btn {
          background: none; border: none; color: #9a9a9a;
          cursor: pointer; font-size: 16px; padding: 2px 4px;
          line-height: 1; font-family: monospace; transition: color 0.15s;
        }
        #sr-close-btn:hover { color: #fff; }

        #sr-stage {
          flex: 1 1 auto;
          display: flex; align-items: center; justify-content: center;
          position: relative; background: #080808; overflow: hidden;
        }
        #sr-stage::before {
          content: ''; position: absolute;
          left: 50%; top: 0; bottom: 0; width: 1px;
          background: #161616; transform: translateX(-50%);
        }
        #sr-word-wrap {
          display: none; align-items: baseline;
          font-size: 42px; font-weight: 700;
          letter-spacing: 0.02em; line-height: 1;
          width: 100%; padding: 0 24px; box-sizing: border-box;
        }
        #sr-word-before {
          color: #6b6b6b; flex: 1; text-align: right;
          overflow: hidden; white-space: nowrap;
        }
        #sr-word-pivot { color: #ff6b35; flex: 0 0 auto; }
        #sr-word-after {
          color: #6b6b6b; flex: 1; text-align: left;
          overflow: hidden; white-space: nowrap;
        }
        #sr-word-idle {
          font-size: 12px; color: #333;
          letter-spacing: 0.1em; text-transform: uppercase;
        }
        #sr-stream-dot {
          position: absolute; top: 12px; right: 12px;
          width: 6px; height: 6px; border-radius: 50%;
          background: #ff6b35; display: none;
          animation: sr-pulse 1s infinite;
        }
        @keyframes sr-pulse { 0%,100%{opacity:1} 50%{opacity:0.2} }
        #sr-stream-dot.active { display: block; }

        #sr-progress-track { height: 2px; background: #141414; flex-shrink: 0; }
        #sr-progress-fill {
          height: 100%; background: #ff6b35; width: 0%;
          transition: width 0.08s linear;
        }

        #sr-controls {
          display: flex; align-items: center; gap: 6px;
          padding: 10px 14px; border-top: 1px solid #1a1a1a; flex-shrink: 0;
        }
        .sr-btn {
          background: #141414; border: 1px solid #1e1e1e; color: #9a9a9a;
          cursor: pointer; border-radius: 5px;
          font-family: 'JetBrains Mono', monospace;
          font-size: 11px; padding: 6px 10px; transition: all 0.15s;
        }
        .sr-btn:hover { background: #1e1e1e; color: #fff; border-color: #2a2a2a; }
        .sr-btn.primary { background: #ff6b35; border-color: #ff6b35; color: #fff; font-weight: 700; }
        .sr-btn.primary:hover { background: #ff7d4d; }

        #sr-wpm-control { display: flex; align-items: center; gap: 4px; margin-left: auto; }
        .sr-wpm-btn {
          background: #141414; border: 1px solid #1e1e1e; color: #9a9a9a;
          width: 22px; height: 22px; border-radius: 4px; cursor: pointer;
          font-size: 14px; line-height: 1; display: flex;
          align-items: center; justify-content: center; transition: all 0.15s;
          font-family: monospace;
        }
        .sr-wpm-btn:hover { background: #1e1e1e; color: #fff; }
        #sr-wpm-val { font-size: 11px; color: #9a9a9a; min-width: 38px; text-align: center; }

        #sr-statusbar {
          padding: 5px 14px; font-size: 10px; color: #333;
          letter-spacing: 0.08em; border-bottom: 1px solid #0f0f0f;
          flex-shrink: 0; height: 22px; display: flex; align-items: center;
        }

        #sr-text-preview { display: none; }
        #sr-empty-state { display: none; }
      `;
      document.head.appendChild(style);
    },

    injectPanel() {
      if (document.getElementById('sr-panel')) return;
      const panel = document.createElement('div');
      panel.id = 'sr-panel';
      panel.innerHTML = `
        <div id="sr-resize-handle"></div>
        <div id="sr-header">
          <span id="sr-title">⚡ SpeedReader</span>
          <button id="sr-close-btn">✕</button>
        </div>
        <div id="sr-stage">
          <div id="sr-stream-dot"></div>
          <div id="sr-word-wrap">
            <span id="sr-word-before"></span><span id="sr-word-pivot"></span><span id="sr-word-after"></span>
          </div>
          <div id="sr-word-idle">waiting for response</div>
        </div>
        <div id="sr-progress-track"><div id="sr-progress-fill"></div></div>
        <div id="sr-controls">
          <button class="sr-btn primary" id="sr-play-btn">▶ Play</button>
          <button class="sr-btn" id="sr-pause-btn">⏸</button>
          <button class="sr-btn" id="sr-restart-btn">↺</button>
          <div id="sr-wpm-control">
            <button class="sr-wpm-btn" id="sr-wpm-down">−</button>
            <span id="sr-wpm-val">300 wpm</span>
            <button class="sr-wpm-btn" id="sr-wpm-up">+</button>
          </div>
        </div>
        <div id="sr-statusbar">IDLE</div>
      `;
      document.body.appendChild(panel);
      this.panelEl = panel;

      panel.querySelector('#sr-close-btn').onclick   = () => this.hidePanel();
      panel.querySelector('#sr-play-btn').onclick    = () => this.play();
      panel.querySelector('#sr-pause-btn').onclick   = () => this.pause();
      panel.querySelector('#sr-restart-btn').onclick = () => this.restart();
      panel.querySelector('#sr-wpm-down').onclick    = () => this.adjustWpm(-25);
      panel.querySelector('#sr-wpm-up').onclick      = () => this.adjustWpm(25);

      this.initResize();
    },

    initResize() {
      const handle = document.getElementById('sr-resize-handle');
      if (!handle) return;
      let startX, startWidth;
      handle.addEventListener('mousedown', (e) => {
        this.isResizing = true;
        startX = e.clientX;
        startWidth = this.panelEl.offsetWidth;
        handle.classList.add('active');
        document.body.style.userSelect = 'none';
        e.preventDefault();
      });
      document.addEventListener('mousemove', (e) => {
        if (!this.isResizing) return;
        const delta = startX - e.clientX;
        const newWidth = Math.min(600, Math.max(280, startWidth + delta));
        this.panelEl.style.width = newWidth + 'px';
        this.panelWidth = newWidth;
        pushLayout(newWidth);
      });
      document.addEventListener('mouseup', () => {
        if (this.isResizing) {
          this.isResizing = false;
          handle.classList.remove('active');
          document.body.style.userSelect = '';
          chrome.storage.local.set({ panelWidth: this.panelWidth });
        }
      });
    },

    showPanel() {
      if (!this.panelEl) return;
      this.panelEl.classList.add('visible');
      this.panelVisible = true;
      pushLayout(this.panelWidth);
    },
    hidePanel() {
      if (!this.panelEl) return;
      this.panelEl.classList.remove('visible');
      this.panelVisible = false;
      resetLayout();
      this.stop();
    },

    startStreaming() {
      this.isPlaying = true;
      const ms = Math.round(60000 / this.wpm);
      let wasEmpty = false;
      this.intervalId = setInterval(() => {
        if (this.streamBuffer.length > 0) {
          wasEmpty = false;
          const word = this.streamBuffer.shift();
          this.currentIndex++;
          this.renderWord(word);
          if (this.wordQueue.length > 0) {
            this.updateProgress((this.currentIndex / this.wordQueue.length) * 100);
          }
        } else {
          if (!wasEmpty) wasEmpty = true;
        }
      }, ms);
    },

    play() {
      this.stop();
      if (!this.wordQueue.length) return;
      this.currentIndex = 0;
      this.streamBuffer = [...this.wordQueue];
      this.isPlaying = true;
      const wrap = document.getElementById('sr-word-wrap');
      const idle = document.getElementById('sr-word-idle');
      if (wrap) wrap.style.display = 'flex';
      if (idle) idle.style.display = 'none';
      this.setStatus('playing · ' + this.wpm + ' wpm');
      const ms = Math.round(60000 / this.wpm);
      this.intervalId = setInterval(() => {
        if (!this.streamBuffer.length) { this.stop(); this.setStatus('done'); return; }
        this.renderWord(this.streamBuffer.shift());
        this.currentIndex++;
        this.updateProgress((this.currentIndex / this.wordQueue.length) * 100);
      }, ms);
    },

    pause() {
      if (this.intervalId) {
        clearInterval(this.intervalId); this.intervalId = null; this.isPlaying = false;
        this.setStatus('paused');
      }
    },
    restart() { this.currentIndex = 0; this.stop(); this.play(); },
    stop() {
      if (this.intervalId) { clearInterval(this.intervalId); this.intervalId = null; }
      this.isPlaying = false;
    },

    renderWord(word) {
      if (!word) return;
      const before = document.getElementById('sr-word-before');
      const pivot  = document.getElementById('sr-word-pivot');
      const after  = document.getElementById('sr-word-after');
      if (!before || !pivot || !after) return;
      const p = Math.max(0, Math.floor(word.length * 0.35));
      before.textContent = word.slice(0, p);
      pivot.textContent  = word[p] || '';
      after.textContent  = word.slice(p + 1);
    },

    updateProgress(pct) {
      const fill = document.getElementById('sr-progress-fill');
      if (fill) fill.style.width = Math.min(100, pct) + '%';
    },
    adjustWpm(delta) {
      this.wpm = Math.min(900, Math.max(100, this.wpm + delta));
      const el = document.getElementById('sr-wpm-val');
      if (el) el.textContent = this.wpm + ' wpm';
      chrome.storage.local.set({ wpm: this.wpm });
      if (this.isPlaying) { this.stop(); this.play(); }
    },
    setStatus(msg) {
      const el = document.getElementById('sr-statusbar');
      if (el) el.textContent = msg.toUpperCase();
    }
  };

  // ─── BOOT ─────────────────────────────────────────────────────────────────
  injectInterceptor();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => sr.init());
  } else {
    sr.init();
  }

})();
