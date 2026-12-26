/*!
 * Rhylead Stage — the visual arrangement, piano roll and automation view.
 * Drawn entirely on canvas. Static content is cached; the playhead and hover
 * highlight are composited on top for smooth transport animation.
 */
(function (root) {
  'use strict';

  const Core = root.RhylCore;
  const FONT_UI = '"HarmonyOS Sans SC", "Avenir Next", "Segoe UI", system-ui, sans-serif';
  const FONT_MONO = '"JetBrains Mono", "SFMono-Regular", "Menlo", "Consolas", monospace';
  const T = {
    text: '#f3f0e9', muted: '#a3a8b6', faint: '#646b7a', dim: '#414855',
    accent: '#ff8a6b', accent2: '#ffd166',
    line: 'rgba(255,255,255,0.055)', lineStrong: 'rgba(255,255,255,0.11)',
    panel: '#0d1016'
  };
  const BLACK_PCS = [1, 3, 6, 8, 10];
  const DRUM_BY_SOUND = Core.DRUM_INFO;

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  function safeColor(input, fallback) {
    if (typeof input !== 'string') return fallback;
    const s = input.trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
    if (/^rgba?\([\d\s.,%]+\)$/.test(s)) return s;
    if (/^hsla?\([\d\s.,%deg]+\)$/.test(s)) return s;
    return fallback;
  }

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function roundRectPath(c, x, y, w, h, r) {
    const radius = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
    c.beginPath();
    c.moveTo(x + radius, y);
    c.arcTo(x + w, y, x + w, y + h, radius);
    c.arcTo(x + w, y + h, x, y + h, radius);
    c.arcTo(x, y + h, x, y, radius);
    c.arcTo(x, y, x + w, y, radius);
    c.closePath();
  }

  function truncateText(c, text, maxWidth) {
    let t = String(text);
    if (c.measureText(t).width <= maxWidth) return t;
    while (t.length > 1 && c.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
    return t + '…';
  }

  function positionLabel(beat, score) {
    try {
      return Core.formatBarsBeats(beat, (score && score.meter) || [4, 4], 4);
    } catch (e) {
      return Number(beat).toFixed(2);
    }
  }

  function valueText(param, value) {
    if (param === 'filter') {
      if (value >= 1000) return (value / 1000).toFixed(value >= 10000 ? 0 : 1) + ' kHz';
      return Math.round(value) + ' Hz';
    }
    if (param === 'pan') return Number(value).toFixed(2);
    return Number(value).toFixed(2) + '×';
  }

  function evalAutomation(points, beat, curve) {
    if (!points || !points.length) return 0;
    if (beat <= points[0][0]) return points[0][1];
    const last = points[points.length - 1];
    if (beat >= last[0]) return last[1];
    let i = 0;
    while (i < points.length - 1 && points[i + 1][0] <= beat) i++;
    if (curve === 'step') return points[i][1];
    const a = points[i];
    const b = points[i + 1] || a;
    if (b[0] === a[0]) return b[1];
    const t = (beat - a[0]) / (b[0] - a[0]);
    return a[1] + (b[1] - a[1]) * t;
  }

  class StageView {
    constructor(options) {
      this.canvas = options.canvas;
      this.wrap = options.wrap;
      this.tooltip = options.tooltip;
      this.onSelectTrack = options.onSelectTrack || function () {};
      this.onSeek = options.onSeek || function () {};
      this.onPreview = options.onPreview || function () {};
      this.onHover = options.onHover || function () {};
      this.onZoomChange = options.onZoomChange || function () {};
      this.ctx = this.canvas.getContext('2d');
      this.staticCanvas = document.createElement('canvas');
      this.sctx = this.staticCanvas.getContext('2d');
      this.dpr = 1;
      this.width = 0;
      this.height = 0;
      this.score = null;
      this.mixState = { channels: {} };
      this.selectedTrackId = null;
      this.mode = 'arrange';
      this.automationParam = null;
      this.loopInfo = null;
      this.playheadBeat = 0;
      this.autoFollow = false;
      this.zoom = 1;
      this.viewStart = 0;
      this.arrangeScroll = 0;
      this.arrangeMaxScroll = 0;
      this.hitList = [];
      this.labelHits = [];
      this.layout = null;
      this.hover = null;
      this._raf = null;
      this._dirty = true;
      this._lastMixSignature = '';
      this._resize = this._resize.bind(this);
      this._onPointerMove = this._onPointerMove.bind(this);
      this._onPointerDown = this._onPointerDown.bind(this);
      this._onPointerLeave = this._onPointerLeave.bind(this);
      this._onWheel = this._onWheel.bind(this);
      this._bind();
      if (typeof ResizeObserver !== 'undefined') {
        this._resizeObserver = new ResizeObserver(this._resize);
        this._resizeObserver.observe(this.wrap);
      }
      window.addEventListener('resize', this._resize);
    }

    _bind() {
      this.canvas.addEventListener('pointermove', this._onPointerMove);
      this.canvas.addEventListener('pointerdown', this._onPointerDown);
      this.canvas.addEventListener('pointerleave', this._onPointerLeave);
      this.canvas.addEventListener('wheel', this._onWheel, { passive: false });
      this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    _resize() {
      const rect = this.wrap.getBoundingClientRect();
      const width = Math.max(0, Math.floor(rect.width));
      const height = Math.max(0, Math.floor(rect.height));
      if (width === 0 || height === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (width === this.width && height === this.height && dpr === this.dpr) return;
      this.width = width;
      this.height = height;
      this.dpr = dpr;
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.canvas.style.width = width + 'px';
      this.canvas.style.height = height + 'px';
      this.staticCanvas.width = Math.round(width * dpr);
      this.staticCanvas.height = Math.round(height * dpr);
      this.markDirty();
    }

    resize() {
      this._resize();
    }

    setScore(score, options) {
      this.score = score;
      this.hover = null;
      this._hideTooltip();
      this.hitList = [];
      this.labelHits = [];
      if (options && options.resetView) {
        this.zoom = 1;
        this.viewStart = 0;
        this.arrangeScroll = 0;
        this.onZoomChange(1, true);
      } else {
        this._clampView();
      }
      this.markDirty();
    }

    resetView() {
      this.zoom = 1;
      this.viewStart = 0;
      this.arrangeScroll = 0;
      this.onZoomChange(1, true);
      this.markDirty();
    }

    setSelectedTrack(id) {
      if (this.selectedTrackId === id) return;
      this.selectedTrackId = id || null;
      this.hover = null;
      this._hideTooltip();
      this.markDirty();
    }

    setMode(mode) {
      if (this.mode === mode) return;
      this.mode = mode;
      this.hover = null;
      this._hideTooltip();
      this.arrangeScroll = 0;
      this.markDirty();
    }

    setAutomationParam(param) {
      this.automationParam = param || null;
      this.hover = null;
      this._hideTooltip();
      this.markDirty();
    }

    setLoopInfo(info) {
      this.loopInfo = info || null;
      this.markDirty();
    }

    setMix(mixState) {
      this.mixState = mixState || { channels: {} };
      const channels = this.mixState.channels || {};
      const signature = Object.keys(channels).sort().map((id) => {
        const ch = channels[id];
        return id + ':' + (ch.mute ? 1 : 0) + (ch.solo ? 1 : 0);
      }).join('|');
      if (signature !== this._lastMixSignature) {
        this._lastMixSignature = signature;
        this.markDirty();
      }
    }

    setPlaying(playing) { this.playing = !!playing; }
    setAutoFollow(enabled) { this.autoFollow = !!enabled; }

    setPlayhead(beat) {
      const b = Math.max(0, Number(beat) || 0);
      let changed = false;
      if (Math.abs(b - this.playheadBeat) > 1e-6) {
        this.playheadBeat = b;
        changed = true;
      }
      if (this.autoFollow && this.zoom > 1 && this.score) {
        const total = Math.max(1, this.score.totalBeats || 1);
        const viewBeats = total / this.zoom;
        const margin = viewBeats * 0.08;
        if (b < this.viewStart + margin || b > this.viewStart + viewBeats - margin) {
          this.viewStart = clamp(b - viewBeats * 0.32, 0, Math.max(0, total - viewBeats));
          this._dirty = true;
        }
      }
      if (changed || this._dirty) this._renderNow();
    }

    getZoom() { return this.zoom; }

    setZoom(next, focusBeat) {
      const z = clamp(next, 1, 16);
      if (Math.abs(z - this.zoom) < 1e-6) return;
      const total = Math.max(1, (this.score && this.score.totalBeats) || 1);
      const oldView = total / this.zoom;
      const center = focusBeat === undefined ? this.viewStart + oldView / 2 : focusBeat;
      this.zoom = z;
      const newView = total / this.zoom;
      if (this.zoom <= 1) this.viewStart = 0;
      else this.viewStart = clamp(center - newView / 2, 0, Math.max(0, total - newView));
      this.onZoomChange(this.zoom, this.zoom <= 1);
      this.markDirty();
    }

    zoomIn() { this.setZoom(this.zoom * 1.4, this.playheadBeat); }
    zoomOut() { this.setZoom(this.zoom / 1.4, this.playheadBeat); }
    zoomFit() { this.setZoom(1); this.viewStart = 0; this.markDirty(); }

    markDirty() {
      this._dirty = true;
      if (this._raf !== null) return;
      this._raf = requestAnimationFrame(() => {
        this._raf = null;
        this._renderNow();
      });
    }

    _clampView() {
      const total = Math.max(1, (this.score && this.score.totalBeats) || 1);
      const view = total / Math.max(1, this.zoom);
      this.viewStart = this.zoom <= 1 ? 0 : clamp(this.viewStart, 0, Math.max(0, total - view));
    }

    _renderNow() {
      if (this.width <= 0 || this.height <= 0) return;
      if (this._dirty) {
        this._renderStatic();
        this._dirty = false;
      }
      this._drawFrame();
    }

    _renderStatic() {
      const c = this.sctx;
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      c.clearRect(0, 0, this.width, this.height);
      this.hitList = [];
      this.labelHits = [];
      this.layout = null;
      if (!this.score) return;
      c.textBaseline = 'middle';
      if (this.mode === 'notes') this._drawNotes(c);
      else if (this.mode === 'automation') this._drawAutomation(c);
      else this._drawArrange(c);
    }

    _drawFrame() {
      const c = this.ctx;
      const cw = this.canvas.width;
      const ch = this.canvas.height;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, cw, ch);
      if (this.staticCanvas.width && this.staticCanvas.height) c.drawImage(this.staticCanvas, 0, 0);
      if (!this.score || !this.layout) return;
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      // Hover outline.
      if (this.hover) {
        if (this.hover.type === 'autoPoint' && this.hover.rect) {
          c.beginPath();
          c.arc(this.hover.rect.x, this.hover.rect.y, 6, 0, Math.PI * 2);
          c.strokeStyle = 'rgba(255,255,255,0.8)';
          c.lineWidth = 1.4;
          c.stroke();
        } else if (this.hover.rect) {
          roundRectPath(c, this.hover.rect.x - 1, this.hover.rect.y - 1.5, this.hover.rect.w + 2, this.hover.rect.h + 3, 3);
          c.strokeStyle = 'rgba(255,255,255,0.72)';
          c.lineWidth = 1.2;
          c.stroke();
        }
      }

      const layout = this.layout;
      const x = this._beatToX(layout, this.playheadBeat);
      if (x >= layout.plotLeft - 0.5 && x <= layout.plotRight + 0.5) {
        c.save();
        c.shadowColor = 'rgba(255,138,107,0.65)';
        c.shadowBlur = 9;
        c.strokeStyle = T.accent;
        c.lineWidth = 1.3;
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, this.height);
        c.stroke();
        c.restore();
        c.fillStyle = T.accent;
        c.beginPath();
        c.moveTo(x - 4.5, 0);
        c.lineTo(x + 4.5, 0);
        c.lineTo(x, 8);
        c.closePath();
        c.fill();
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
    }

    _layoutFor(labelWidth) {
      const total = Math.max(1e-6, (this.score && this.score.totalBeats) || 1);
      const viewBeats = total / Math.max(1, this.zoom);
      this._clampView();
      const viewStart = this.viewStart;
      const viewEnd = Math.min(total, viewStart + viewBeats);
      const plotLeft = labelWidth;
      const plotRight = Math.max(plotLeft + 20, this.width - 10);
      const plotWidth = plotRight - plotLeft;
      const pxPerBeat = plotWidth / viewBeats;
      const barBeats = Math.max(1e-6, (this.score && this.score.barBeats) || 4);
      return { total, viewBeats, viewStart, viewEnd, plotLeft, plotRight, plotWidth, pxPerBeat, barBeats, labelWidth };
    }

    _beatToX(layout, beat) {
      return layout.plotLeft + (beat - layout.viewStart) * layout.pxPerBeat;
    }

    _drawRuler(c, layout, title) {
      const rh = 28;
      c.save();
      c.fillStyle = 'rgba(255,255,255,0.022)';
      c.fillRect(0, 0, this.width, rh);
      c.fillStyle = 'rgba(255,255,255,0.07)';
      c.fillRect(0, rh - 1, this.width, 1);
      c.fillStyle = T.faint;
      c.font = '600 9px ' + FONT_UI;
      c.textAlign = 'left';
      c.fillText(String(title).toUpperCase(), 15, 14);

      const barBeats = layout.barBeats;
      const barWidth = barBeats * layout.pxPerBeat;
      let every = 1;
      while (barWidth * every < 42) every *= 2;
      const firstBar = Math.max(0, Math.floor(layout.viewStart / barBeats));
      const lastBar = Math.ceil(layout.viewEnd / barBeats);
      for (let bar = firstBar; bar <= lastBar; bar++) {
        const beat = bar * barBeats;
        const x = this._beatToX(layout, beat);
        if (x < layout.plotLeft - 0.5 || x > layout.plotRight + 0.5) continue;
        const xx = Math.round(x) + 0.5;
        c.strokeStyle = 'rgba(255,255,255,0.1)';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(xx, 18);
        c.lineTo(xx, rh);
        c.stroke();
        if (bar % every === 0) {
          c.fillStyle = T.muted;
          c.font = '500 10px ' + FONT_MONO;
          c.textAlign = 'left';
          c.fillText(String(bar + 1), Math.min(x + 5, layout.plotRight - 24), 13);
        }
      }
      if (layout.pxPerBeat >= 17) {
        const firstBeat = Math.floor(layout.viewStart);
        const lastBeat = Math.ceil(layout.viewEnd);
        for (let b = firstBeat; b <= lastBeat; b++) {
          if (Math.abs(b - Math.round(b / barBeats) * barBeats) < 1e-5) continue;
          const x = this._beatToX(layout, b);
          if (x < layout.plotLeft || x > layout.plotRight) continue;
          const xx = Math.round(x) + 0.5;
          c.strokeStyle = 'rgba(255,255,255,0.07)';
          c.beginPath();
          c.moveTo(xx, 23);
          c.lineTo(xx, rh);
          c.stroke();
        }
      }
      if (layout.pxPerBeat >= 54) {
        const firstSixteenth = Math.floor(layout.viewStart * 4);
        const lastSixteenth = Math.ceil(layout.viewEnd * 4);
        for (let s = firstSixteenth; s <= lastSixteenth; s++) {
          const b = s / 4;
          if (Math.abs(b - Math.round(b)) < 1e-6) continue;
          const x = this._beatToX(layout, b);
          if (x < layout.plotLeft || x > layout.plotRight) continue;
          c.strokeStyle = 'rgba(255,255,255,0.035)';
          c.beginPath();
          c.moveTo(Math.round(x) + 0.5, 25);
          c.lineTo(Math.round(x) + 0.5, rh);
          c.stroke();
        }
      }
      c.restore();
    }

    _drawTimeGrid(c, layout, top, bottom) {
      const barBeats = layout.barBeats;
      c.save();
      c.beginPath();
      c.rect(layout.plotLeft, top, layout.plotWidth, bottom - top);
      c.clip();
      c.lineWidth = 1;

      const firstBar = Math.floor(layout.viewStart / barBeats);
      const lastBar = Math.ceil(layout.viewEnd / barBeats);
      for (let bar = firstBar; bar <= lastBar; bar++) {
        const x = this._beatToX(layout, bar * barBeats);
        if (x < layout.plotLeft - 0.5 || x > layout.plotRight + 0.5) continue;
        c.strokeStyle = T.lineStrong;
        c.beginPath();
        c.moveTo(Math.round(x) + 0.5, top);
        c.lineTo(Math.round(x) + 0.5, bottom);
        c.stroke();
      }
      if (layout.pxPerBeat >= 15) {
        const firstBeat = Math.floor(layout.viewStart);
        const lastBeat = Math.ceil(layout.viewEnd);
        c.strokeStyle = 'rgba(255,255,255,0.042)';
        for (let b = firstBeat; b <= lastBeat; b++) {
          if (Math.abs(b - Math.round(b / barBeats) * barBeats) < 1e-5) continue;
          const x = this._beatToX(layout, b);
          if (x < layout.plotLeft || x > layout.plotRight) continue;
          c.beginPath();
          c.moveTo(Math.round(x) + 0.5, top);
          c.lineTo(Math.round(x) + 0.5, bottom);
          c.stroke();
        }
      }
      if (layout.pxPerBeat >= 50) {
        const first16 = Math.floor(layout.viewStart * 4);
        const last16 = Math.ceil(layout.viewEnd * 4);
        c.strokeStyle = 'rgba(255,255,255,0.022)';
        for (let s = first16; s <= last16; s++) {
          const b = s / 4;
          if (Math.abs(b - Math.round(b)) < 1e-6) continue;
          const x = this._beatToX(layout, b);
          if (x < layout.plotLeft || x > layout.plotRight) continue;
          c.beginPath();
          c.moveTo(Math.round(x) + 0.5, top);
          c.lineTo(Math.round(x) + 0.5, bottom);
          c.stroke();
        }
      }
      c.restore();
    }

    _drawLoopOverlay(c, layout, top, bottom) {
      const info = this.loopInfo;
      if (!info || !info.enabled) return;
      const total = layout.total;
      const start = clamp(Number(info.start) || 0, 0, total);
      const end = clamp(Number(info.end) || total, 0, total);
      if (end - start < 0.01) return;
      const rawX1 = this._beatToX(layout, start);
      const rawX2 = this._beatToX(layout, end);
      if (rawX2 < layout.plotLeft || rawX1 > layout.plotRight) return;
      const x1 = clamp(rawX1, layout.plotLeft, layout.plotRight);
      const x2 = clamp(rawX2, layout.plotLeft, layout.plotRight);
      c.save();
      c.fillStyle = 'rgba(255,176,105,0.045)';
      c.fillRect(x1, top, Math.max(0, x2 - x1), bottom - top);
      c.strokeStyle = 'rgba(255,192,128,0.38)';
      c.lineWidth = 1;
      c.setLineDash([4, 4]);
      c.beginPath();
      c.moveTo(Math.round(x1) + 0.5, top);
      c.lineTo(Math.round(x1) + 0.5, bottom);
      c.moveTo(Math.round(x2) + 0.5, top);
      c.lineTo(Math.round(x2) + 0.5, bottom);
      c.stroke();
      c.setLineDash([]);
      c.fillStyle = 'rgba(255,198,146,0.8)';
      c.font = '600 8px ' + FONT_UI;
      c.textAlign = 'left';
      c.fillText('LOOP', Math.min(x1 + 6, layout.plotRight - 32), top + 10);
      c.restore();
    }

    _drawArrange(c) {
      const score = this.score;
      const tracks = score.tracks || [];
      const sections = score.sections || [];
      const labelWidth = this.width < 680 ? 108 : 138;
      const layout = this._layoutFor(labelWidth);
      layout.rulerHeight = 28;
      layout.trackAreaTop = 28 + (sections.length ? 22 : 0);
      this._drawRuler(c, layout, 'Tracks');

      if (sections.length) {
        const bandTop = 28;
        const bandH = 22;
        c.save();
        c.beginPath();
        c.rect(0, bandTop, this.width, bandH);
        c.clip();
        c.fillStyle = 'rgba(255,255,255,0.015)';
        c.fillRect(0, bandTop, this.width, bandH);
        layout.viewStart = this.viewStart;
        sections.forEach((section) => {
          const s = clamp(Number(section.start) || 0, 0, layout.total);
          const e = clamp(section.end === undefined || section.end === null ? layout.total : section.end, 0, layout.total);
          if (e <= s) return;
          const x1 = Math.max(layout.plotLeft, this._beatToX(layout, s));
          const x2 = Math.min(layout.plotRight, this._beatToX(layout, e));
          if (x2 <= layout.plotLeft || x1 >= layout.plotRight) return;
          const color = safeColor(section.color, T.accent);
          c.globalAlpha = 0.12;
          c.fillStyle = color;
          roundRectPath(c, x1 + 1, bandTop + 4, Math.max(2, x2 - x1 - 2), bandH - 8, 4);
          c.fill();
          c.globalAlpha = 0.85;
          c.fillStyle = color;
          c.font = '600 8.5px ' + FONT_UI;
          c.textAlign = 'left';
          c.fillText(truncateText(c, String(section.name || '').toUpperCase(), Math.max(0, x2 - x1 - 12)), x1 + 7, bandTop + 14);
          c.globalAlpha = 1;
        });
        c.strokeStyle = T.line;
        c.beginPath();
        c.moveTo(0, bandTop + bandH - 0.5);
        c.lineTo(this.width, bandTop + bandH - 0.5);
        c.stroke();
        c.restore();
      }

      const sectionH = sections.length ? 22 : 0;
      const trackAreaTop = 28 + sectionH;
      const trackAreaHeight = Math.max(20, this.height - trackAreaTop - 2);
      const laneHeight = tracks.length ? clamp(trackAreaHeight / tracks.length, 46, 74) : 46;
      const totalHeight = laneHeight * tracks.length;
      this.arrangeMaxScroll = Math.max(0, totalHeight - trackAreaHeight);
      this.arrangeScroll = clamp(this.arrangeScroll, 0, this.arrangeMaxScroll);
      const scrollY = this.arrangeScroll;
      this.layout = Object.assign(layout, {
        mode: 'arrange', headerHeight: trackAreaTop, rulerHeight: 28,
        trackAreaTop: trackAreaTop, trackAreaHeight: trackAreaHeight,
        laneHeight: laneHeight, scrollY: scrollY, trackCount: tracks.length
      });

      const anySolo = tracks.some((t) => {
        const ch = this.mixState.channels && this.mixState.channels[t.id];
        return ch && ch.solo;
      });

      // Lane backgrounds and labels.
      c.save();
      c.beginPath();
      c.rect(0, trackAreaTop, this.width, this.height - trackAreaTop);
      c.clip();
      tracks.forEach((track, index) => {
        const top = trackAreaTop - scrollY + index * laneHeight;
        const bottom = top + laneHeight;
        if (bottom < trackAreaTop || top > this.height) return;
        const selected = track.id === this.selectedTrackId;
        const ch = this.mixState.channels && this.mixState.channels[track.id];
        const color = safeColor(track.color, T.accent);
        c.fillStyle = index % 2 === 0 ? 'rgba(255,255,255,0.012)' : 'rgba(255,255,255,0.022)';
        c.fillRect(0, top, this.width, laneHeight);
        if (selected) {
          c.globalAlpha = 0.075;
          c.fillStyle = color;
          c.fillRect(0, top, this.width, laneHeight);
          c.globalAlpha = 1;
        }
        c.globalAlpha = selected ? 0.95 : 0.38;
        c.fillStyle = color;
        c.fillRect(0, top, 3, laneHeight);
        c.globalAlpha = 1;
        c.fillStyle = 'rgba(255,255,255,0.045)';
        c.fillRect(0, Math.round(bottom) - 1, this.width, 1);
        // Collapse label-column separator across the lane.
        c.fillStyle = 'rgba(6,8,12,0.52)';
        c.fillRect(0, top, labelWidth, laneHeight - 1);
        c.fillStyle = 'rgba(255,255,255,0.06)';
        c.fillRect(labelWidth - 1, top, 1, laneHeight - 1);
        c.fillStyle = 'rgba(255,255,255,0.035)';
        c.fillRect(labelWidth, top, layout.plotWidth, 0.5);
        c.strokeStyle = 'rgba(255,255,255,0.045)';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(labelWidth + 0.5, top);
        c.lineTo(labelWidth + 0.5, bottom);
        c.stroke();
        this.labelHits.push({ trackId: track.id, x: 0, y: top, w: labelWidth, h: laneHeight });
      });
      c.restore();

      this._drawTimeGrid(c, layout, trackAreaTop, this.height);
      this._drawLoopOverlay(c, layout, trackAreaTop, this.height);

      // Notes, drums and ambience.
      const trackStats = tracks.map((track) => {
        let min = Infinity, max = -Infinity;
        (track.notes || []).forEach((ev) => {
          if (ev.kind === 'note' && ev.midi < min) min = ev.midi;
          if (ev.kind === 'note' && ev.midi > max) max = ev.midi;
        });
        return Number.isFinite(min) ? { min: min, max: max } : null;
      });

      tracks.forEach((track, index) => {
        const top = trackAreaTop - scrollY + index * laneHeight;
        const bottom = top + laneHeight;
        if (bottom < trackAreaTop || top > this.height) return;
        const selected = track.id === this.selectedTrackId;
        const ch = this.mixState.channels && this.mixState.channels[track.id];
        const muted = (ch && ch.mute) || (anySolo && !(ch && ch.solo));
        const baseAlpha = muted ? 0.28 : (selected ? 0.95 : 0.72);
        const color = safeColor(track.color, T.accent);
        c.save();
        c.beginPath();
        c.rect(layout.plotLeft, top, layout.plotWidth, laneHeight);
        c.clip();

        const ambientEvents = track.ambient || [];
        ambientEvents.forEach((ev) => {
          if (ev.start + ev.dur <= layout.viewStart || ev.start >= layout.viewEnd) return;
          const x1 = this._beatToX(layout, ev.start);
          const x2 = this._beatToX(layout, ev.start + ev.dur);
          const rx = Math.max(layout.plotLeft, x1);
          const rw = Math.min(layout.plotRight, x2) - rx;
          if (rw <= 0) return;
          c.globalAlpha = muted ? 0.09 : 0.14;
          c.fillStyle = color;
          roundRectPath(c, rx, top + 5, rw, laneHeight - 10, 5);
          c.fill();
          c.globalAlpha = muted ? 0.2 : 0.35;
          c.strokeStyle = color;
          c.lineWidth = 1;
          c.stroke();
          if (rw > 42) {
            c.globalAlpha = muted ? 0.4 : 0.72;
            c.fillStyle = color;
            c.font = '600 8px ' + FONT_UI;
            c.textAlign = 'left';
            c.fillText(String(ev.type).toUpperCase(), rx + 7, top + 15);
          }
          c.globalAlpha = 1;
          this.hitList.push({
            type: 'ambient', trackId: track.id, event: ev, color: color,
            rect: { x: rx, y: top + 5, w: rw, h: laneHeight - 10 },
            title: String(ev.type).toUpperCase(),
            detail: positionLabel(ev.start, score) + ' · ' + Number(ev.dur).toFixed(2) + ' 拍 · 增益 ' + Math.round((ev.gain || 0) * 100) + '%'
          });
        });

        const stat = trackStats[index];
        const noteH = clamp(laneHeight * 0.075, 3.2, 5.6);
        (track.notes || []).forEach((ev) => {
          if (ev.start + ev.dur <= layout.viewStart || ev.start >= layout.viewEnd) return;
          if (ev.kind === 'note') {
            if (!stat) return;
            let lo = Math.floor(stat.min) - 1;
            let hi = Math.ceil(stat.max) + 1;
            if (hi - lo < 12) {
              const pad = Math.ceil((12 - (hi - lo)) / 2);
              lo -= pad; hi += pad;
            }
            lo = Math.max(0, lo); hi = Math.min(127, hi);
            const span = Math.max(1, hi - lo);
            const usable = Math.max(1, laneHeight - 12 - noteH);
            const y = top + 6 + (hi - ev.midi) / span * usable;
            const x1 = this._beatToX(layout, ev.start);
            const x2 = this._beatToX(layout, ev.start + ev.dur);
            const rx = Math.max(layout.plotLeft, x1);
            const rw = Math.min(layout.plotRight, x2) - rx;
            if (rw <= 0) return;
            const a = baseAlpha * (0.58 + 0.4 * (ev.vel || 0.7));
            c.globalAlpha = a;
            c.fillStyle = color;
            roundRectPath(c, rx, y, Math.max(1.6, rw), noteH, Math.min(2.5, noteH / 2));
            c.fill();
            if (selected) {
              c.globalAlpha = Math.min(1, a + 0.25);
              c.strokeStyle = 'rgba(255,255,255,0.22)';
              c.lineWidth = 0.6;
              c.stroke();
            }
            c.globalAlpha = 1;
            this.hitList.push({
              type: 'note', trackId: track.id, event: ev, color: color,
              rect: { x: rx, y: y, w: Math.max(1.6, rw), h: noteH },
              title: ev.pitch,
              detail: positionLabel(ev.start, score) + ' · ' + Number(ev.dur).toFixed(2) + ' 拍 · 力度 ' + Math.round((ev.vel || 0) * 100) + '%'
            });
          } else if (ev.kind === 'drum') {
            const x = this._beatToX(layout, ev.start);
            if (x < layout.plotLeft - 2 || x > layout.plotRight + 2) return;
            const info = DRUM_BY_SOUND[ev.sound] || { color: color, label: ev.sound };
            const swatch = safeColor(info.color, color);
            const y = top + laneHeight - 15;
            const w = clamp(layout.pxPerBeat * 0.34, 3.5, 16);
            c.globalAlpha = Math.max(0.3, baseAlpha) * (0.65 + 0.35 * (ev.vel || 0.8));
            c.fillStyle = swatch;
            roundRectPath(c, Math.max(layout.plotLeft, x), y, Math.max(2, Math.min(w, layout.plotRight - x)), 5, 2.2);
            c.fill();
            c.globalAlpha = 1;
            this.hitList.push({
              type: 'drum', trackId: track.id, event: ev, color: swatch,
              rect: { x: Math.max(layout.plotLeft, x), y: y - 3, w: Math.max(w, 4), h: 11 },
              title: info.label,
              detail: positionLabel(ev.start, score) + ' · 力度 ' + Math.round((ev.vel || 0) * 100) + '%'
            });
          }
        });
        c.restore();
      });

      // Track labels after events so they stay crisp.
      c.save();
      c.beginPath();
      c.rect(0, trackAreaTop, this.width, this.height - trackAreaTop);
      c.clip();
      tracks.forEach((track, index) => {
        const top = trackAreaTop - scrollY + index * laneHeight;
        const bottom = top + laneHeight;
        if (bottom < trackAreaTop || top > this.height) return;
        const selected = track.id === this.selectedTrackId;
        const ch = this.mixState.channels && this.mixState.channels[track.id];
        const muted = (ch && ch.mute) || (anySolo && !(ch && ch.solo));
        const color = safeColor(track.color, T.accent);
        const titleY = top + laneHeight * 0.4;
        const subY = top + laneHeight * 0.68;
        c.globalAlpha = muted ? 0.45 : 1;
        c.fillStyle = color;
        c.beginPath();
        c.arc(16, titleY, 3.4, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = selected ? T.text : '#cfd3dd';
        c.font = '600 12.5px ' + FONT_UI;
        c.textAlign = 'left';
        c.fillText(truncateText(c, track.name, labelWidth - 38), 26, titleY + 0.5);
        c.fillStyle = muted ? T.dim : T.faint;
        c.font = '500 8.5px ' + FONT_MONO;
        c.fillText(truncateText(c, String(track.label || track.instrument).toUpperCase(), labelWidth - 34), 26, subY);
        if (muted) {
          c.fillStyle = 'rgba(255,116,116,0.85)';
          c.font = '700 8px ' + FONT_UI;
          c.textAlign = 'right';
          c.fillText('M', labelWidth - 10, titleY + 0.5);
        }
        c.globalAlpha = 1;
        if (selected) {
          c.fillStyle = color;
          c.fillRect(0, top, 3, laneHeight);
        }
      });
      c.restore();

      // Vertical scrollbar for large arrangements.
      if (this.arrangeMaxScroll > 0) {
        const trackX = this.width - 6;
        const barTop = trackAreaTop + 8;
        const barH = Math.max(16, trackAreaHeight - 16);
        const thumbH = Math.max(18, barH * trackAreaHeight / (totalHeight || 1));
        const thumbTop = barTop + (barH - thumbH) * (scrollY / this.arrangeMaxScroll);
        c.fillStyle = 'rgba(255,255,255,0.06)';
        roundRectPath(c, trackX, barTop, 3, barH, 1.5);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,0.22)';
        roundRectPath(c, trackX, thumbTop, 3, thumbH, 1.5);
        c.fill();
      }

      if (!tracks.length) {
        // The DOM empty overlay carries the call to action; keep the canvas calm.
        c.fillStyle = 'rgba(255,255,255,0.012)';
        c.fillRect(0, trackAreaTop, this.width, this.height - trackAreaTop);
      }
    }

    _drawNotes(c) {
      const score = this.score;
      const track = (score.tracks || []).find((t) => t.id === this.selectedTrackId) || null;
      const ambientOnly = track && (!track.notes || !track.notes.length) && track.ambient && track.ambient.length;
      const drum = track && track.engine === 'drumkit';
      const labelWidth = track ? (drum ? (this.width < 680 ? 48 : 58) : (ambientOnly ? (this.width < 680 ? 58 : 76) : (this.width < 680 ? 38 : 46))) : 46;
      const layout = this._layoutFor(labelWidth);
      layout.rulerHeight = 28;
      this._drawRuler(c, layout, ambientOnly ? 'Ambient' : (drum ? 'Kit' : 'Pitch'));
      this.layout = Object.assign(layout, { mode: 'notes', headerHeight: 28, labelWidth: labelWidth });
      c.fillStyle = 'rgba(255,255,255,0.012)';
      c.fillRect(0, 28, this.width, this.height - 28);
      this._drawTimeGrid(c, layout, 28, this.height);
      this._drawLoopOverlay(c, layout, 28, this.height);
      if (!track) return;
      const color = safeColor(track.color, T.accent);
      const ch = this.mixState.channels && this.mixState.channels[track.id];
      const muted = !!(ch && ch.mute);

      if (ambientOnly) {
        const types = [];
        track.ambient.forEach((ev) => { if (types.indexOf(ev.type) === -1) types.push(ev.type); });
        const rowH = (this.height - 28) / Math.max(1, types.length);
        const top = 28;
        types.forEach((type, row) => {
          const yTop = top + row * rowH;
          if (row % 2 === 1) {
            c.fillStyle = 'rgba(255,255,255,0.017)';
            c.fillRect(0, yTop, this.width, rowH);
          }
          c.fillStyle = T.line;
          c.fillRect(0, yTop + rowH - 1, this.width, 1);
          c.fillStyle = T.muted;
          c.font = '600 10px ' + FONT_UI;
          c.textAlign = 'left';
          c.fillText(type.toUpperCase(), 12, yTop + rowH / 2);
        });
        c.save();
        c.beginPath();
        c.rect(layout.plotLeft, top, layout.plotWidth, this.height - top);
        c.clip();
        track.ambient.forEach((ev) => {
          if (ev.start + ev.dur <= layout.viewStart || ev.start >= layout.viewEnd) return;
          const row = types.indexOf(ev.type);
          const yTop = top + row * rowH;
          const x1 = Math.max(layout.plotLeft, this._beatToX(layout, ev.start));
          const x2 = Math.min(layout.plotRight, this._beatToX(layout, ev.start + ev.dur));
          if (x2 <= x1) return;
          c.globalAlpha = muted ? 0.15 : 0.28;
          c.fillStyle = color;
          roundRectPath(c, x1, yTop + 7, x2 - x1, rowH - 14, 7);
          c.fill();
          c.globalAlpha = muted ? 0.3 : 0.55;
          c.strokeStyle = color;
          c.lineWidth = 1;
          c.stroke();
          c.globalAlpha = muted ? 0.35 : 0.8;
          c.fillStyle = '#ffffff';
          c.font = '600 9px ' + FONT_MONO;
          c.textAlign = 'left';
          c.fillText(Number(ev.dur).toFixed(2) + 'b', x1 + 9, yTop + rowH / 2);
          c.globalAlpha = 1;
          this.hitList.push({
            type: 'ambient', trackId: track.id, event: ev, color: color,
            rect: { x: x1, y: yTop + 7, w: x2 - x1, h: rowH - 14 },
            title: ev.type.toUpperCase(),
            detail: positionLabel(ev.start, score) + ' · ' + Number(ev.dur).toFixed(2) + ' 拍 · 增益 ' + Math.round((ev.gain || 0) * 100) + '%'
          });
        });
        c.restore();
        return;
      }

      if (drum) {
        const used = Core.DRUM_ORDER.filter((s) => track.notes.some((ev) => ev.kind === 'drum' && ev.sound === s));
        if (!used.length) return;
        const top = 28;
        const rowH = (this.height - top) / used.length;
        used.forEach((sound, row) => {
          const yTop = top + row * rowH;
          if (row % 2 === 1) {
            c.fillStyle = 'rgba(255,255,255,0.017)';
            c.fillRect(0, yTop, this.width, rowH);
          }
          const info = DRUM_BY_SOUND[sound] || { label: sound, color: color };
          c.fillStyle = T.line;
          c.fillRect(0, yTop + rowH - 1, this.width, 1);
          c.fillStyle = safeColor(info.color, color);
          c.beginPath();
          c.arc(13, yTop + rowH / 2, 3, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = T.muted;
          c.font = '600 9px ' + FONT_UI;
          c.textAlign = 'left';
          c.fillText(String(info.label).toUpperCase(), 21, yTop + rowH / 2);
        });
        c.save();
        c.beginPath();
        c.rect(layout.plotLeft, top, layout.plotWidth, this.height - top);
        c.clip();
        track.notes.forEach((ev) => {
          if (ev.kind !== 'drum') return;
          const row = used.indexOf(ev.sound);
          if (row < 0) return;
          const x = this._beatToX(layout, ev.start);
          if (x < layout.plotLeft - 4 || x > layout.plotRight + 4) return;
          const yTop = top + row * rowH;
          const info = DRUM_BY_SOUND[ev.sound] || { color: color };
          const swatch = safeColor(info.color, color);
          const barH = Math.max(5, Math.min(16, rowH * 0.42));
          const barW = clamp(layout.pxPerBeat * 0.28, 4, 22);
          c.globalAlpha = muted ? 0.35 : 1;
          c.fillStyle = swatch;
          roundRectPath(c, Math.max(layout.plotLeft, x), yTop + (rowH - barH) / 2, Math.min(barW, layout.plotRight - x), barH, barH / 2);
          c.fill();
          c.globalAlpha = 1;
          this.hitList.push({
            type: 'drum', trackId: track.id, event: ev, color: swatch,
            rect: { x: Math.max(layout.plotLeft, x), y: yTop + (rowH - barH) / 2, w: Math.min(barW, layout.plotRight - x), h: barH },
            title: info.label,
            detail: positionLabel(ev.start, score) + ' · 力度 ' + Math.round((ev.vel || 0) * 100) + '%'
          });
        });
        c.restore();
        return;
      }

      const notes = (track.notes || []).filter((ev) => ev.kind === 'note');
      if (!notes.length) return;
      let min = Infinity, max = -Infinity;
      notes.forEach((ev) => { if (ev.midi < min) min = ev.midi; if (ev.midi > max) max = ev.midi; });
      let lo = Math.floor(min) - 1;
      let hi = Math.ceil(max) + 1;
      if (hi - lo < 12) {
        const pad = Math.ceil((12 - (hi - lo)) / 2);
        lo -= pad; hi += pad;
      }
      lo = Math.max(0, lo); hi = Math.min(127, hi);
      const rows = Math.max(1, hi - lo + 1);
      const top = 28;
      const bottom = this.height - 4;
      const rowH = (bottom - top) / rows;
      const noteH = clamp(rowH * 0.7, 3, 9);

      c.save();
      c.beginPath();
      c.rect(layout.plotLeft, top, layout.plotWidth, bottom - top);
      c.clip();
      // Pitch rows.
      for (let p = lo; p <= hi; p++) {
        const yTop = top + (hi - p) * rowH;
        if (BLACK_PCS.indexOf(p % 12) !== -1) {
          c.fillStyle = 'rgba(0,0,0,0.16)';
          c.fillRect(layout.plotLeft, yTop, layout.plotWidth, rowH);
        } else if (p % 12 === 0) {
          c.fillStyle = 'rgba(255,255,255,0.035)';
          c.fillRect(layout.plotLeft, yTop, layout.plotWidth, rowH);
        }
        c.fillStyle = 'rgba(255,255,255,0.045)';
        c.fillRect(layout.plotLeft, Math.round(yTop + rowH) - 1, layout.plotWidth, 1);
      }
      c.restore();

      // Pitch labels.
      c.save();
      c.fillStyle = 'rgba(6,8,12,0.5)';
      c.fillRect(0, 28, labelWidth - 1, this.height - 28);
      c.fillStyle = 'rgba(255,255,255,0.06)';
      c.fillRect(labelWidth - 1, 28, 1, this.height - 28);
      for (let p = lo; p <= hi; p++) {
        const yTop = top + (hi - p) * rowH;
        const show = rowH >= 11 || p % 12 === 0;
        if (!show) continue;
        c.fillStyle = p % 12 === 0 ? '#8a91a0' : '#5f6675';
        c.font = '600 ' + (rowH >= 11 ? '9px ' : '8px ') + FONT_MONO;
        c.textAlign = 'right';
        c.fillText(Core.midiToNote(p), labelWidth - 8, yTop + rowH / 2);
      }
      c.restore();

      this._drawTimeGrid(c, layout, 28, this.height);
      this._drawLoopOverlay(c, layout, 28, this.height);

      c.save();
      c.beginPath();
      c.rect(layout.plotLeft, top, layout.plotWidth, bottom - top);
      c.clip();
      notes.forEach((ev) => {
        if (ev.start + ev.dur <= layout.viewStart || ev.start >= layout.viewEnd) return;
        const x1 = Math.max(layout.plotLeft, this._beatToX(layout, ev.start));
        const x2 = Math.min(layout.plotRight, this._beatToX(layout, ev.start + ev.dur));
        if (x2 <= x1) return;
        const yCenter = top + (hi - ev.midi + 0.5) * rowH;
        const y = yCenter - noteH / 2;
        c.globalAlpha = muted ? 0.32 : 0.72 + 0.25 * (ev.vel || 0.7);
        c.fillStyle = color;
        roundRectPath(c, x1, y, Math.max(2, x2 - x1), noteH, Math.min(3, noteH / 2));
        c.fill();
        c.globalAlpha = 1;
        c.strokeStyle = 'rgba(255,255,255,0.18)';
        c.lineWidth = 0.7;
        c.stroke();
        this.hitList.push({
          type: 'note', trackId: track.id, event: ev, color: color,
          rect: { x: x1, y: y, w: Math.max(2, x2 - x1), h: noteH },
          title: ev.pitch,
          detail: positionLabel(ev.start, score) + ' · ' + Number(ev.dur).toFixed(2) + ' 拍 · 力度 ' + Math.round((ev.vel || 0) * 100) + '%'
        });
      });
      c.restore();
    }

    _drawAutomation(c) {
      const score = this.score;
      const track = (score.tracks || []).find((t) => t.id === this.selectedTrackId) || null;
      const labelWidth = this.width < 680 ? 98 : 122;
      const layout = this._layoutFor(labelWidth);
      layout.rulerHeight = 28;
      const param = this.automationParam;
      const auto = track && param ? (track.automations || []).find((a) => a.param === param) : null;
      const title = param ? (param === 'filter' ? 'FILTER · HZ' : param.toUpperCase() + ' · ×') : 'AUTOMATION';
      this._drawRuler(c, layout, title);
      this.layout = Object.assign(layout, { mode: 'automation', headerHeight: 28, labelWidth: labelWidth, param: param });
      c.fillStyle = 'rgba(255,255,255,0.012)';
      c.fillRect(0, 28, this.width, this.height - 28);
      this._drawTimeGrid(c, layout, 28, this.height);
      this._drawLoopOverlay(c, layout, 28, this.height);
      if (!track || !auto) return;

      const points = auto.points || [];
      const color = safeColor(track.color, T.accent);
      const topPad = 18;
      const plotTop = 28 + topPad;
      const plotBottom = this.height - 26;
      const plotH = Math.max(40, plotBottom - plotTop);
      let minV;
      let maxV;
      let log = false;
      if (param === 'filter') {
        log = true;
        minV = 20;
        maxV = 20000;
      } else if (param === 'pan') {
        minV = -1; maxV = 1;
      } else {
        let maxPoint = 1;
        points.forEach((p) => { if (p[1] > maxPoint) maxPoint = p[1]; });
        maxV = Math.max(1, Math.ceil(maxPoint * 10) / 10);
        minV = 0;
      }
      let ticks;
      if (log) ticks = [50, 200, 1000, 5000, 16000];
      else if (param === 'pan') ticks = [-1, -0.5, 0, 0.5, 1];
      else {
        ticks = [];
        for (let i = 0; i <= 4; i++) ticks.push(minV + (maxV - minV) * (i / 4));
      }
      const logMin = Math.log(Math.max(1, minV));
      const logMax = Math.log(Math.max(1, maxV));
      const toT = (v) => {
        if (log) return (Math.log(Math.max(1, v)) - logMin) / Math.max(1e-9, logMax - logMin);
        return (v - minV) / Math.max(1e-9, maxV - minV);
      };
      const valToY = (v) => plotBottom - clamp(toT(v), 0, 1) * plotH;

      c.save();
      c.fillStyle = 'rgba(6,8,12,0.36)';
      c.fillRect(0, 28, labelWidth - 1, this.height - 28);
      c.fillStyle = T.muted;
      c.font = '600 9px ' + FONT_MONO;
      c.textAlign = 'right';
      ticks.forEach((t) => {
        c.fillStyle = 'rgba(255,255,255,0.12)';
        c.fillRect(layout.plotLeft, Math.round(valToY(t)) + 0.5, layout.plotWidth, 1);
        c.fillStyle = 'rgba(255,255,255,0.07)';
        c.beginPath();
        c.arc(labelWidth - 6, valToY(t), 1.4, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#7e8594';
        c.font = '600 8.5px ' + FONT_MONO;
        c.fillText(param === 'filter' ? (t >= 1000 ? (t / 1000).toFixed(t >= 10000 ? 0 : 1) + 'k' : String(t)) : (param === 'pan' ? Number(t).toFixed(1) : Number(t).toFixed(2)), labelWidth - 14, valToY(t));
      });
      c.restore();

      // Build the visible curve.
      const curvePoints = [[layout.viewStart, evalAutomation(points, layout.viewStart, auto.curve)]];
      points.forEach((p) => {
        if (p[0] > layout.viewStart + 1e-6 && p[0] < layout.viewEnd - 1e-6) curvePoints.push(p);
      });
      curvePoints.push([layout.viewEnd, evalAutomation(points, layout.viewEnd, auto.curve)]);

      const trace = (closeToBottom) => {
        c.beginPath();
        let first = true;
        let prevY = null;
        curvePoints.forEach((p) => {
          const x = this._beatToX(layout, p[0]);
          const y = valToY(p[1]);
          if (first) { c.moveTo(x, y); first = false; }
          else if (auto.curve === 'step' && prevY !== null) {
            c.lineTo(x, prevY);
            c.lineTo(x, y);
          } else c.lineTo(x, y);
          prevY = y;
        });
        if (closeToBottom) {
          const xEnd = this._beatToX(layout, layout.viewEnd);
          const xStart = this._beatToX(layout, layout.viewStart);
          c.lineTo(xEnd, plotBottom);
          c.lineTo(xStart, plotBottom);
          c.closePath();
        }
      };

      c.save();
      c.beginPath();
      c.rect(layout.plotLeft, 28, layout.plotWidth, this.height - 28);
      c.clip();
      trace(true);
      c.globalAlpha = 0.1;
      c.fillStyle = color;
      c.fill();
      trace(false);
      c.globalAlpha = 0.95;
      c.strokeStyle = color;
      c.lineWidth = 1.6;
      c.lineJoin = 'round';
      c.lineCap = 'round';
      c.stroke();
      c.globalAlpha = 1;

      const visiblePoints = points.filter((p) => p[0] >= layout.viewStart - 1e-6 && p[0] <= layout.viewEnd + 1e-6);
      const drawDots = visiblePoints.length <= 140;
      visiblePoints.forEach((p) => {
        const x = this._beatToX(layout, p[0]);
        const y = valToY(p[1]);
        if (drawDots) {
          c.beginPath();
          c.arc(x, y, 2.7, 0, Math.PI * 2);
          c.fillStyle = '#0d1016';
          c.fill();
          c.strokeStyle = color;
          c.lineWidth = 1.4;
          c.stroke();
        }
        this.hitList.push({
          type: 'autoPoint', trackId: track.id, event: null, color: color, param: param,
          beat: p[0], value: p[1],
          rect: { x: x, y: y },
          title: param.toUpperCase() + ' · ' + valueText(param, p[1]),
          detail: positionLabel(p[0], score) + ' · ' + valueText(param, p[1])
        });
      });
      c.restore();
    }

    _findHit(x, y) {
      for (let i = this.hitList.length - 1; i >= 0; i--) {
        const hit = this.hitList[i];
        if (hit.type === 'autoPoint') {
          const dx = x - hit.rect.x;
          const dy = y - hit.rect.y;
          if (dx * dx + dy * dy <= 64) return hit;
        } else if (hit.rect) {
          const r = hit.rect;
          if (x >= r.x - 2 && x <= r.x + r.w + 2 && y >= r.y - 3 && y <= r.y + r.h + 3) return hit;
        }
      }
      return null;
    }

    _labelHit(x, y) {
      if (!this.labelHits.length) return null;
      for (let i = this.labelHits.length - 1; i >= 0; i--) {
        const h = this.labelHits[i];
        if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h;
      }
      return null;
    }

    _showTooltip(hit, clientX, clientY) {
      if (!this.tooltip || !hit) { this._hideTooltip(); return; }
      const rect = this.wrap.getBoundingClientRect();
      const color = safeColor(hit.color, T.accent);
      this.tooltip.innerHTML =
        '<div class="tt-head"><span class="tt-dot" style="background:' + escapeHtml(color) + '"></span><b>' + escapeHtml(hit.title || '') + '</b></div>' +
        '<div class="tt-body">' + escapeHtml(hit.detail || '') + '</div>';
      this.tooltip.hidden = false;
      const tx = clientX - rect.left + 16;
      const ty = clientY - rect.top + 18;
      const maxX = this.wrap.clientWidth - this.tooltip.offsetWidth - 8;
      const maxY = this.wrap.clientHeight - this.tooltip.offsetHeight - 8;
      this.tooltip.style.left = Math.max(8, Math.min(tx, maxX)) + 'px';
      this.tooltip.style.top = Math.max(8, Math.min(ty, maxY)) + 'px';
    }

    _hideTooltip() {
      if (this.tooltip) this.tooltip.hidden = true;
    }

    _onPointerMove(event) {
      if (!this.score || !this.layout) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const hit = this._findHit(x, y);
      if (hit !== this.hover) {
        this.hover = hit;
        if (hit) this._showTooltip(hit, event.clientX, event.clientY);
        else this._hideTooltip();
        this.onHover(hit);
        this._renderNow();
      } else if (hit) {
        this._showTooltip(hit, event.clientX, event.clientY);
      }
      if (this.canvas.style.cursor !== (hit ? 'pointer' : 'default')) this.canvas.style.cursor = hit ? 'pointer' : 'default';
    }

    _onPointerDown(event) {
      if (!this.score || !this.layout) return;
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      const rect = this.canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const hit = this._findHit(x, y);
      if (hit) {
        if (hit.type === 'autoPoint') this.onSeek(hit.beat);
        else this.onPreview(hit.trackId, hit.event, hit);
        return;
      }
      if (this.mode === 'arrange') {
        const label = this._labelHit(x, y);
        if (label) {
          this.onSelectTrack(label.trackId);
          return;
        }
        if (x < this.layout.plotLeft && y >= this.layout.trackAreaTop) return;
      }
      if (y < 0 || y > this.height) return;
      if (x >= this.layout.plotLeft || y < this.layout.rulerHeight) {
        const beat = this.layout.viewStart + (x - this.layout.plotLeft) / this.layout.pxPerBeat;
        this.onSeek(clamp(beat, 0, this.score.totalBeats || 0));
      }
    }

    _onPointerLeave() {
      if (this.hover) {
        this.hover = null;
        this._hideTooltip();
        this.onHover(null);
        this._renderNow();
      } else {
        this._hideTooltip();
      }
      this.canvas.style.cursor = 'default';
    }

    _onWheel(event) {
      if (!this.layout || !this.score) return;
      let handled = false;
      const rect = this.canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const factor = Math.exp(-event.deltaY * 0.0018);
        const next = clamp(this.zoom * factor, 1, 16);
        if (Math.abs(next - this.zoom) > 1e-4) {
          const total = Math.max(1, this.score.totalBeats || 1);
          const viewBeat = this.viewStart + (x - this.layout.plotLeft) / this.layout.pxPerBeat;
          setTimeout(() => this.setZoom(next, viewBeat), 0);
          // setZoom will use its center; the setTimeout prevents wheel events from
          // compounding against the previous layout in one frame.
        }
        return;
      }
      if (this.mode === 'arrange' && Math.abs(event.deltaY) > Math.abs(event.deltaX) && this.arrangeMaxScroll > 0) {
        this.arrangeScroll = clamp(this.arrangeScroll + event.deltaY, 0, this.arrangeMaxScroll);
        event.preventDefault();
        this.markDirty();
        handled = true;
      }
      if (!handled && this.zoom > 1) {
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : (event.shiftKey ? event.deltaY : 0);
        if (Math.abs(delta) > 0) {
          const total = Math.max(1, this.score.totalBeats || 1);
          const viewBeats = total / this.zoom;
          this.viewStart = clamp(this.viewStart + delta / this.layout.pxPerBeat, 0, Math.max(0, total - viewBeats));
          event.preventDefault();
          this.markDirty();
        }
      }
    }
  }

  root.RhylStage = { StageView: StageView, T: T };
})(typeof globalThis !== 'undefined' ? globalThis : this);
