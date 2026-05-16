import type { OrchestratorSnapshot, SnapshotRunningEntry, SnapshotRetryEntry } from './types.js';

/**
 * Renders a rich, SSE-powered HTML dashboard for hatice.
 * Inspired by a warm, editorial design language.
 * Tailwind CSS via CDN + custom design tokens.
 */
export function renderLiveDashboard(snapshot: OrchestratorSnapshot): string {
  const runningRows = snapshot.running.length > 0
    ? snapshot.running.map((r: SnapshotRunningEntry) =>
        `<tr class="group border-b border-sand-200 last:border-0 transition-colors hover:bg-sand-50">
          <td class="py-3.5 px-4 font-semibold text-clay-900">
            <div class="flex items-center gap-2">
              <a class="text-clay-900 underline decoration-sand-300 underline-offset-2 hover:text-ember-700" href="${codexViewerHref(r.identifier)}">${esc(r.identifier)}</a>
              <a class="text-xs font-medium text-ember-600 underline decoration-ember-200 underline-offset-2 hover:text-ember-700" href="${codexViewerHref(r.identifier)}">Open stream</a>
              ${stopButtonHtml(r.identifier)}
            </div>
          </td>
          <td class="py-3.5 px-4"><span class="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${stateBadgeClass(r.state)}">${esc(r.state)}</span></td>
          <td class="py-3.5 px-4 tabular-nums text-clay-600">${r.runtimeSeconds.toFixed(0)}s</td>
          <td class="py-3.5 px-4 tabular-nums text-clay-600">${fmt(r.tokenUsage.totalTokens)}</td>
          <td class="py-3.5 px-4 text-clay-400 max-w-[280px] truncate text-sm">${esc(r.lastEvent ?? '-')}</td>
        </tr>`
      ).join('')
    : '<tr><td colspan="5" class="py-8 text-center text-clay-400 italic text-sm">No agents running</td></tr>';

  const retryRows = snapshot.retrying.length > 0
    ? snapshot.retrying.map((r: SnapshotRetryEntry) =>
        `<tr class="group border-b border-sand-200 last:border-0 transition-colors hover:bg-sand-50">
          <td class="py-3.5 px-4 font-semibold text-clay-900">${esc(r.identifier)}</td>
          <td class="py-3.5 px-4 tabular-nums text-clay-600">${r.attempt}</td>
          <td class="py-3.5 px-4 tabular-nums text-clay-600">${(r.nextRetryInMs / 1000).toFixed(1)}s</td>
          <td class="py-3.5 px-4 text-rose-600 max-w-[360px] truncate text-sm">${esc(r.lastError ?? '-')}</td>
        </tr>`
      ).join('')
    : '<tr><td colspan="4" class="py-8 text-center text-clay-400 italic text-sm">No retries pending</td></tr>';

  const totals = snapshot.totals;
  const costUsd = computeCostFromRunning(snapshot.running);
  const cacheRead = sumField(snapshot.running, 'cacheReadInputTokens');
  const cacheCreation = sumField(snapshot.running, 'cacheCreationInputTokens');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>hatice — dashboard</title>
<noscript><meta http-equiv="refresh" content="5"></noscript>
<script src="https://cdn.tailwindcss.com"></script>
<script>
tailwind.config = {
  theme: {
    extend: {
      colors: {
        sand: {
          50: '#FAFAF7',
          100: '#F5F0E8',
          200: '#E8E0D0',
          300: '#D4C9B5',
          400: '#B8A88E',
          500: '#9C8B6E',
          600: '#7D6F56',
          700: '#5E5340',
          800: '#40392C',
          900: '#231F18',
        },
        clay: {
          50: '#F9F8F7',
          100: '#F0EDEA',
          200: '#DDD8D2',
          300: '#C4BCB2',
          400: '#A09689',
          500: '#7D7266',
          600: '#635A50',
          700: '#4A433B',
          800: '#332E28',
          900: '#1C1917',
        },
        ember: {
          50: '#FFF8F1',
          100: '#FFE8D1',
          200: '#FFCFA0',
          300: '#FFB06B',
          400: '#FF8C38',
          500: '#E07020',
          600: '#C05A10',
          700: '#9A4508',
          800: '#6F3206',
          900: '#442004',
        },
        sage: {
          50: '#F4F7F4',
          100: '#E0E8E0',
          200: '#B8CCB8',
          300: '#8BAF8B',
          400: '#5E8E5E',
          500: '#3D7A3D',
          600: '#2D5F2D',
          700: '#224822',
          800: '#183218',
          900: '#0F1F0F',
        },
      },
      fontFamily: {
        display: ['"Instrument Serif"', 'Georgia', 'serif'],
        body: ['"DM Sans"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Fira Code"', 'monospace'],
      },
      animation: {
        'breathe': 'breathe 3s ease-in-out infinite',
        'slide-up': 'slideUp 0.5s cubic-bezier(0.16, 1, 0.3, 1)',
        'fade-in': 'fadeIn 0.6s ease-out',
        'flash-row': 'flashRow 0.8s ease-out',
      },
      keyframes: {
        breathe: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.4' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(12px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        flashRow: {
          '0%': { backgroundColor: 'rgba(224, 112, 32, 0.08)' },
          '100%': { backgroundColor: 'transparent' },
        },
      },
    },
  },
}
</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,300;0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  body { font-family: 'DM Sans', system-ui, sans-serif; }
  .tabular-nums { font-variant-numeric: tabular-nums; }
  .grain::before {
    content: '';
    position: fixed;
    inset: 0;
    opacity: 0.015;
    background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)'/%3E%3C/svg%3E");
    pointer-events: none;
    z-index: 50;
  }
</style>
</head>
<body class="grain bg-sand-100 text-clay-800 min-h-screen antialiased">

<!-- Ambient background -->
<div class="fixed inset-0 pointer-events-none overflow-hidden -z-10">
  <div class="absolute -top-1/4 -right-1/4 w-[800px] h-[800px] rounded-full bg-gradient-to-br from-ember-100/40 via-sand-200/20 to-transparent blur-3xl"></div>
  <div class="absolute -bottom-1/4 -left-1/4 w-[600px] h-[600px] rounded-full bg-gradient-to-tr from-sage-100/30 via-sand-100/10 to-transparent blur-3xl"></div>
</div>

<div class="max-w-6xl mx-auto px-6 py-10">

  <!-- Header -->
  <header class="flex items-end justify-between mb-12 animate-fade-in">
    <div>
      <h1 class="font-display text-5xl text-clay-900 tracking-tight leading-none mb-2">hatice</h1>
      <p class="text-clay-400 text-sm tracking-wide">Autonomous agent orchestrator</p>
    </div>
    <div class="flex items-center gap-4">
      <span id="status-badge" class="inline-flex items-center gap-2 text-xs font-medium tracking-wider uppercase px-3.5 py-1.5 rounded-full bg-sage-50 text-sage-600 border border-sage-200">
        <span class="w-1.5 h-1.5 rounded-full bg-sage-500 animate-breathe"></span>
        live
      </span>
      <span class="text-xs text-clay-400 font-mono tabular-nums" id="uptime">${formatUptime(totals.secondsRunning)}</span>
    </div>
  </header>

  <!-- Stat cards -->
  <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-10" id="stats-grid">
    <div class="group relative bg-white/70 backdrop-blur-sm border border-sand-200 rounded-2xl p-5 transition-all hover:border-sand-300 hover:shadow-sm animate-slide-up" style="animation-delay: 0ms">
      <div class="text-[11px] font-medium text-clay-400 uppercase tracking-widest mb-1">Running</div>
      <div class="text-3xl font-semibold text-clay-900 font-mono tabular-nums" id="stat-running">${snapshot.running.length}</div>
      <div class="absolute top-4 right-4 w-8 h-8 rounded-full bg-ember-50 flex items-center justify-center">
        <svg class="w-4 h-4 text-ember-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/><path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
      </div>
    </div>
    <div class="group relative bg-white/70 backdrop-blur-sm border border-sand-200 rounded-2xl p-5 transition-all hover:border-sand-300 hover:shadow-sm animate-slide-up" style="animation-delay: 60ms">
      <div class="text-[11px] font-medium text-clay-400 uppercase tracking-widest mb-1">Retrying</div>
      <div class="text-3xl font-semibold text-clay-900 font-mono tabular-nums" id="stat-retrying">${snapshot.retrying.length}</div>
      <div class="absolute top-4 right-4 w-8 h-8 rounded-full bg-amber-50 flex items-center justify-center">
        <svg class="w-4 h-4 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
      </div>
    </div>
    <div class="group relative bg-white/70 backdrop-blur-sm border border-sand-200 rounded-2xl p-5 transition-all hover:border-sand-300 hover:shadow-sm animate-slide-up" style="animation-delay: 120ms">
      <div class="text-[11px] font-medium text-clay-400 uppercase tracking-widest mb-1">Completed</div>
      <div class="text-3xl font-semibold text-clay-900 font-mono tabular-nums" id="stat-completed">${snapshot.completed}</div>
      <div class="absolute top-4 right-4 w-8 h-8 rounded-full bg-sage-50 flex items-center justify-center">
        <svg class="w-4 h-4 text-sage-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
      </div>
    </div>
    <div class="group relative bg-white/70 backdrop-blur-sm border border-sand-200 rounded-2xl p-5 transition-all hover:border-sand-300 hover:shadow-sm animate-slide-up" style="animation-delay: 180ms">
      <div class="text-[11px] font-medium text-clay-400 uppercase tracking-widest mb-1">Total Tokens</div>
      <div class="text-3xl font-semibold text-clay-900 font-mono tabular-nums" id="stat-tokens">${fmt(totals.totalTokens)}</div>
      <div class="absolute top-4 right-4 w-8 h-8 rounded-full bg-clay-50 flex items-center justify-center">
        <svg class="w-4 h-4 text-clay-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"/></svg>
      </div>
    </div>
  </div>

  <!-- System info bar -->
  <div class="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3 mb-8 bg-white/50 backdrop-blur-sm border border-sand-200 rounded-xl text-xs text-clay-500" id="info-bar">
    <div class="flex items-center gap-2">
      <span class="w-1.5 h-1.5 rounded-full bg-sage-500" id="rate-limit-dot"></span>
      <span id="rate-limit-text">Rate limit OK</span>
    </div>
    <div class="w-px h-3 bg-sand-300"></div>
    <div>Poll: <span class="font-mono font-medium text-clay-700" id="poll-interval">${(snapshot.polling.intervalMs / 1000).toFixed(0)}s</span></div>
    <div class="w-px h-3 bg-sand-300"></div>
    <div>Next: <span class="font-mono font-medium text-clay-700" id="poll-next">${(snapshot.polling.nextPollInMs / 1000).toFixed(1)}s</span></div>
  </div>

  <!-- Running agents -->
  <section class="mb-10 animate-slide-up" style="animation-delay: 250ms">
    <div class="flex items-center gap-3 mb-4">
      <h2 class="font-display text-2xl text-clay-900">Running Agents</h2>
      <span class="text-xs font-mono text-clay-400 bg-sand-200/60 px-2 py-0.5 rounded">${snapshot.running.length}</span>
    </div>
    <div class="bg-white/70 backdrop-blur-sm border border-sand-200 rounded-2xl overflow-hidden">
      <table class="w-full">
        <thead>
          <tr class="border-b border-sand-200 bg-sand-50/50">
            <th class="text-left py-3 px-4 text-[11px] font-semibold text-clay-400 uppercase tracking-widest">Identifier</th>
            <th class="text-left py-3 px-4 text-[11px] font-semibold text-clay-400 uppercase tracking-widest">State</th>
            <th class="text-left py-3 px-4 text-[11px] font-semibold text-clay-400 uppercase tracking-widest">Age</th>
            <th class="text-left py-3 px-4 text-[11px] font-semibold text-clay-400 uppercase tracking-widest">Tokens</th>
            <th class="text-left py-3 px-4 text-[11px] font-semibold text-clay-400 uppercase tracking-widest">Last Event</th>
          </tr>
        </thead>
        <tbody id="running-tbody" class="font-mono text-sm">${runningRows}</tbody>
      </table>
    </div>
  </section>

  <!-- Retry queue -->
  <section class="mb-10 animate-slide-up" style="animation-delay: 350ms">
    <div class="flex items-center gap-3 mb-4">
      <h2 class="font-display text-2xl text-clay-900">Retry Queue</h2>
      <span class="text-xs font-mono text-clay-400 bg-sand-200/60 px-2 py-0.5 rounded">${snapshot.retrying.length}</span>
    </div>
    <div class="bg-white/70 backdrop-blur-sm border border-sand-200 rounded-2xl overflow-hidden">
      <table class="w-full">
        <thead>
          <tr class="border-b border-sand-200 bg-sand-50/50">
            <th class="text-left py-3 px-4 text-[11px] font-semibold text-clay-400 uppercase tracking-widest">Identifier</th>
            <th class="text-left py-3 px-4 text-[11px] font-semibold text-clay-400 uppercase tracking-widest">Attempt</th>
            <th class="text-left py-3 px-4 text-[11px] font-semibold text-clay-400 uppercase tracking-widest">Next Retry</th>
            <th class="text-left py-3 px-4 text-[11px] font-semibold text-clay-400 uppercase tracking-widest">Last Error</th>
          </tr>
        </thead>
        <tbody id="retry-tbody" class="font-mono text-sm">${retryRows}</tbody>
      </table>
    </div>
  </section>

  <!-- Token usage grid -->
  <section class="mb-10 animate-slide-up" style="animation-delay: 450ms">
    <h2 class="font-display text-2xl text-clay-900 mb-4">Token Usage</h2>
    <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3" id="token-grid">
      <div class="bg-white/70 backdrop-blur-sm border border-sand-200 rounded-xl p-4 text-center transition-all hover:border-sand-300">
        <div class="text-[10px] font-medium text-clay-400 uppercase tracking-widest mb-1">Input</div>
        <div class="text-lg font-semibold text-clay-800 font-mono tabular-nums" id="tok-input">${fmt(totals.inputTokens)}</div>
      </div>
      <div class="bg-white/70 backdrop-blur-sm border border-sand-200 rounded-xl p-4 text-center transition-all hover:border-sand-300">
        <div class="text-[10px] font-medium text-clay-400 uppercase tracking-widest mb-1">Output</div>
        <div class="text-lg font-semibold text-clay-800 font-mono tabular-nums" id="tok-output">${fmt(totals.outputTokens)}</div>
      </div>
      <div class="bg-white/70 backdrop-blur-sm border border-sand-200 rounded-xl p-4 text-center transition-all hover:border-sand-300">
        <div class="text-[10px] font-medium text-clay-400 uppercase tracking-widest mb-1">Total</div>
        <div class="text-lg font-semibold text-clay-800 font-mono tabular-nums" id="tok-total">${fmt(totals.totalTokens)}</div>
      </div>
      <div class="bg-white/70 backdrop-blur-sm border border-sand-200 rounded-xl p-4 text-center transition-all hover:border-sand-300">
        <div class="text-[10px] font-medium text-clay-400 uppercase tracking-widest mb-1">Cache Read</div>
        <div class="text-lg font-semibold text-clay-800 font-mono tabular-nums" id="tok-cache-read">${fmt(cacheRead)}</div>
      </div>
      <div class="bg-white/70 backdrop-blur-sm border border-sand-200 rounded-xl p-4 text-center transition-all hover:border-sand-300">
        <div class="text-[10px] font-medium text-clay-400 uppercase tracking-widest mb-1">Cache Create</div>
        <div class="text-lg font-semibold text-clay-800 font-mono tabular-nums" id="tok-cache-create">${fmt(cacheCreation)}</div>
      </div>
      <div class="bg-white/70 backdrop-blur-sm border border-sand-200 rounded-xl p-4 text-center transition-all hover:border-sand-300">
        <div class="text-[10px] font-medium text-clay-400 uppercase tracking-widest mb-1">Cost</div>
        <div class="text-lg font-semibold text-sage-600 font-mono tabular-nums" id="tok-cost">$${costUsd.toFixed(4)}</div>
      </div>
    </div>
  </section>

  <!-- Footer -->
  <footer class="pt-8 border-t border-sand-200 text-center animate-fade-in" style="animation-delay: 550ms">
    <p class="text-xs text-clay-400">
      <span class="font-display italic text-clay-500">hatice</span>
      <span class="mx-2 text-sand-300">&middot;</span>
      autonomous agent orchestrator
      <span class="mx-2 text-sand-300">&middot;</span>
      powered by Codex app-server over stdio
    </p>
  </footer>

</div>

<script>
(function() {
  'use strict';

  function esc(s) { var d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
  function fmt(n) { return Number(n).toLocaleString(); }
  function formatUptime(s) {
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = Math.floor(s % 60);
    return (h > 0 ? h + 'h ' : '') + m + 'm ' + sec + 's';
  }
  function stateBadgeClass(st) {
    var s = (st || '').toLowerCase();
    if (s === 'error' || s === 'failed') return 'bg-rose-50 text-rose-600 border border-rose-200';
    if (s === 'waiting' || s === 'stalled') return 'bg-amber-50 text-amber-600 border border-amber-200';
    if (s === 'done' || s === 'completed') return 'bg-sage-50 text-sage-600 border border-sage-200';
    return 'bg-ember-50 text-ember-600 border border-ember-200';
  }
  function codexViewerHref(identifier) {
    return '/codex-jsonl/view?identifier=' + encodeURIComponent(identifier);
  }
  function stopButtonHtml(identifier) {
    return '<button class="rounded-full border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-600 transition hover:border-rose-300 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60" type="button" data-stop-identifier="' + esc(identifier) + '">Stop</button>';
  }
  async function requestStop(identifier, button) {
    if (!identifier) return;
    if (button) {
      button.disabled = true;
      button.textContent = 'Stopping...';
    }
    try {
      var response = await fetch('/api/v1/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identifier }),
      });
      var body = await response.json().catch(function() { return {}; });
      if (!response.ok) {
        throw new Error(body.error || ('HTTP ' + response.status));
      }
      return fetch('/api/v1/state')
        .then(function(r) { return r.json(); })
        .then(updateDashboard);
    } catch (error) {
      if (button) {
        button.disabled = false;
        button.textContent = 'Stop';
      }
      window.alert('Failed to stop agent: ' + ((error && error.message) || String(error)));
    }
  }
  function flash(el) {
    if (!el) return;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = 'flashRow 0.8s ease-out';
  }

  function updateDashboard(snap) {
    var el;
    el = document.getElementById('stat-running'); if (el) { el.textContent = snap.running.length; flash(el.closest('.group')); }
    el = document.getElementById('stat-retrying'); if (el) { el.textContent = snap.retrying.length; flash(el.closest('.group')); }
    el = document.getElementById('stat-completed'); if (el) { el.textContent = snap.completed; flash(el.closest('.group')); }
    el = document.getElementById('stat-tokens'); if (el) { el.textContent = fmt(snap.totals.totalTokens); flash(el.closest('.group')); }

    el = document.getElementById('poll-interval'); if (el) el.textContent = (snap.polling.intervalMs / 1000).toFixed(0) + 's';
    el = document.getElementById('poll-next'); if (el) el.textContent = (snap.polling.nextPollInMs / 1000).toFixed(1) + 's';
    el = document.getElementById('uptime'); if (el) el.textContent = formatUptime(snap.totals.secondsRunning);

    el = document.getElementById('tok-input'); if (el) el.textContent = fmt(snap.totals.inputTokens);
    el = document.getElementById('tok-output'); if (el) el.textContent = fmt(snap.totals.outputTokens);
    el = document.getElementById('tok-total'); if (el) el.textContent = fmt(snap.totals.totalTokens);

    var cacheRead = 0, cacheCreate = 0, costUsd = 0;
    snap.running.forEach(function(r) {
      cacheRead += (r.tokenUsage && r.tokenUsage.cacheReadInputTokens) || 0;
      cacheCreate += (r.tokenUsage && r.tokenUsage.cacheCreationInputTokens) || 0;
      costUsd += (r.tokenUsage && r.tokenUsage.costUsd) || 0;
    });
    el = document.getElementById('tok-cache-read'); if (el) el.textContent = fmt(cacheRead);
    el = document.getElementById('tok-cache-create'); if (el) el.textContent = fmt(cacheCreate);
    el = document.getElementById('tok-cost'); if (el) el.textContent = '$' + costUsd.toFixed(4);

    var tbody = document.getElementById('running-tbody');
    if (tbody) {
      if (snap.running.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="py-8 text-center text-clay-400 italic text-sm">No agents running</td></tr>';
      } else {
        tbody.innerHTML = snap.running.map(function(r) {
          return '<tr class="group border-b border-sand-200 last:border-0 transition-colors hover:bg-sand-50">' +
            '<td class="py-3.5 px-4 font-semibold text-clay-900"><div class="flex items-center gap-2"><a class="text-clay-900 underline decoration-sand-300 underline-offset-2 hover:text-ember-700" href="' + codexViewerHref(r.identifier) + '">' + esc(r.identifier) + '</a><a class="text-xs font-medium text-ember-600 underline decoration-ember-200 underline-offset-2 hover:text-ember-700" href="' + codexViewerHref(r.identifier) + '">Open stream</a>' + stopButtonHtml(r.identifier) + '</div></td>' +
            '<td class="py-3.5 px-4"><span class="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ' + stateBadgeClass(r.state) + '">' + esc(r.state) + '</span></td>' +
            '<td class="py-3.5 px-4 tabular-nums text-clay-600">' + r.runtimeSeconds.toFixed(0) + 's</td>' +
            '<td class="py-3.5 px-4 tabular-nums text-clay-600">' + fmt(r.tokenUsage.totalTokens) + '</td>' +
            '<td class="py-3.5 px-4 text-clay-400 max-w-[280px] truncate text-sm">' + esc(r.lastEvent || '-') + '</td>' +
            '</tr>';
        }).join('');
      }
      flash(tbody);
    }

    var rtbody = document.getElementById('retry-tbody');
    if (rtbody) {
      if (snap.retrying.length === 0) {
        rtbody.innerHTML = '<tr><td colspan="4" class="py-8 text-center text-clay-400 italic text-sm">No retries pending</td></tr>';
      } else {
        rtbody.innerHTML = snap.retrying.map(function(r) {
          return '<tr class="group border-b border-sand-200 last:border-0 transition-colors hover:bg-sand-50">' +
            '<td class="py-3.5 px-4 font-semibold text-clay-900">' + esc(r.identifier) + '</td>' +
            '<td class="py-3.5 px-4 tabular-nums text-clay-600">' + r.attempt + '</td>' +
            '<td class="py-3.5 px-4 tabular-nums text-clay-600">' + (r.nextRetryInMs / 1000).toFixed(1) + 's</td>' +
            '<td class="py-3.5 px-4 text-rose-600 max-w-[360px] truncate text-sm">' + esc(r.lastError || '-') + '</td>' +
            '</tr>';
        }).join('');
      }
      flash(rtbody);
    }
  }

  // SSE integration
  if (typeof EventSource !== 'undefined') {
    var badge = document.getElementById('status-badge');
    var es = new EventSource('/api/v1/events');

    es.onopen = function() {
      if (badge) {
        badge.className = 'inline-flex items-center gap-2 text-xs font-medium tracking-wider uppercase px-3.5 py-1.5 rounded-full bg-sage-50 text-sage-600 border border-sage-200';
        badge.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-sage-500 animate-breathe"></span> live';
      }
    };

    es.onerror = function() {
      if (badge) {
        badge.className = 'inline-flex items-center gap-2 text-xs font-medium tracking-wider uppercase px-3.5 py-1.5 rounded-full bg-rose-50 text-rose-600 border border-rose-200';
        badge.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span> offline';
      }
    };

    es.onmessage = function(e) {
      try {
        var data = JSON.parse(e.data);
        if (data && data.running !== undefined) { updateDashboard(data); }
      } catch(ex) {}
    };

    es.addEventListener('state:updated', function() {
      fetch('/api/v1/state')
        .then(function(r) { return r.json(); })
        .then(updateDashboard)
        .catch(function() {
          if (badge) {
            badge.className = 'inline-flex items-center gap-2 text-xs font-medium tracking-wider uppercase px-3.5 py-1.5 rounded-full bg-rose-50 text-rose-600 border border-rose-200';
            badge.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span> offline';
          }
        });
    });
  } else {
    setInterval(function() {
      fetch('/api/v1/state')
        .then(function(r) { return r.json(); })
        .then(updateDashboard)
        .catch(function() {});
    }, 5000);
  }

  document.addEventListener('click', function(event) {
    var target = event.target;
    if (!(target instanceof Element)) return;
    var button = target.closest('[data-stop-identifier]');
    if (!(button instanceof HTMLButtonElement)) return;
    var identifier = button.getAttribute('data-stop-identifier');
    if (!identifier) return;
    if (!window.confirm('Stop running agent ' + identifier + '?')) return;
    void requestStop(identifier, button);
  });
})();
</script>
</body>
</html>`;
}

export function renderCodexJsonlViewer(identifier: string): string {
  const safeIdentifier = esc(identifier);
  const streamHref = codexJsonlHref(identifier);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Codex JSONL Stream — ${safeIdentifier}</title>
<script src="https://cdn.tailwindcss.com"></script>
<script>
tailwind.config = {
  theme: {
    extend: {
      colors: {
        sand: {
          50: '#FAFAF7',
          100: '#F5F0E8',
          200: '#E8E0D0',
          300: '#D4C9B5',
          400: '#B8A88E',
          500: '#9C8B6E',
          600: '#7D6F56',
          700: '#5E5340',
          800: '#40392C',
          900: '#231F18',
        },
        clay: {
          50: '#F9F8F7',
          100: '#F0EDEA',
          200: '#DDD8D2',
          300: '#C4BCB2',
          400: '#A09689',
          500: '#7D7266',
          600: '#635A50',
          700: '#4A433B',
          800: '#332E28',
          900: '#1C1917',
        },
        ember: {
          500: '#E07020',
          600: '#C05A10',
        },
        sage: {
          500: '#3D7A3D',
          600: '#2D5F2D',
        },
      },
      fontFamily: {
        display: ['"Instrument Serif"', 'Georgia', 'serif'],
        body: ['"DM Sans"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Fira Code"', 'monospace'],
      },
    },
  },
}
</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,300;0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
</head>
<body class="min-h-screen bg-sand-100 text-clay-900" style="font-family: 'DM Sans', system-ui, sans-serif;">
  <div class="mx-auto max-w-6xl px-6 py-8">
    <header class="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div>
        <a class="text-sm text-clay-500 underline decoration-sand-300 underline-offset-2 hover:text-ember-700" href="/">Back to dashboard</a>
        <h1 class="mt-2 font-display text-4xl leading-none">Codex JSONL Stream</h1>
        <p class="mt-2 text-sm text-clay-500">${safeIdentifier}</p>
      </div>
      <div class="flex items-center gap-3">
        <span id="stream-status" class="rounded-full bg-sand-200 px-3 py-1 text-xs font-medium uppercase tracking-wide text-clay-600">connecting</span>
        <button id="stop-agent" class="rounded-full border border-rose-200 px-3 py-1 text-xs font-medium uppercase tracking-wide text-rose-600 transition hover:border-rose-300 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60" type="button">Stop agent</button>
        <a class="text-sm text-ember-600 underline decoration-ember-200 underline-offset-2 hover:text-ember-700" href="${streamHref}" target="_blank" rel="noreferrer">Raw jsonl</a>
      </div>
    </header>

    <section class="overflow-hidden rounded-3xl border border-sand-200 bg-white shadow-sm">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-sand-200 bg-sand-50 px-4 py-3">
        <div class="flex items-center gap-2">
          <button data-view-mode="human" class="rounded-full bg-clay-900 px-3 py-1 text-xs font-medium text-sand-100" type="button">Human view</button>
          <button data-view-mode="raw" class="rounded-full border border-sand-300 bg-white px-3 py-1 text-xs font-medium text-clay-600 hover:border-sand-400 hover:text-clay-900" type="button">Raw jsonl</button>
        </div>
        <div class="flex items-center gap-3">
          <span id="human-entry-count" class="text-xs font-medium uppercase tracking-wide text-clay-500">0 entries</span>
          <button id="focus-toggle" class="rounded-full border border-sand-300 bg-white px-3 py-1 text-xs font-medium text-clay-600 hover:border-sand-400 hover:text-clay-900" type="button">Focus replies: on</button>
          <button id="scroll-toggle" class="rounded-full border border-sand-300 bg-white px-3 py-1 text-xs font-medium text-clay-600 hover:border-sand-400 hover:text-clay-900" type="button">Auto-scroll: on</button>
        </div>
      </div>
      <div class="border-b border-sand-100 bg-white px-4 py-2 text-xs text-clay-500">
        Assistant replies stay in the main column. Activity updates, tool calls, outputs, reasoning, and metadata move into the quieter side rail while reply focus is on.
      </div>
      <div id="human-stream-output" class="h-[70vh] overflow-auto bg-sand-50 p-4"></div>
      <pre id="raw-stream-output" class="hidden h-[70vh] overflow-auto bg-clay-900 p-4 font-mono text-sm leading-6 text-sand-100"></pre>
    </section>
  </div>

  <script>
  (function() {
    'use strict';

    var humanOutput = document.getElementById('human-stream-output');
    var rawOutput = document.getElementById('raw-stream-output');
    var countOutput = document.getElementById('human-entry-count');
    var status = document.getElementById('stream-status');
    var toggle = document.getElementById('scroll-toggle');
    var focusToggle = document.getElementById('focus-toggle');
    var stopButton = document.getElementById('stop-agent');
    var modeButtons = Array.prototype.slice.call(document.querySelectorAll('[data-view-mode]'));
    var autoScroll = true;
    var replyFocus = true;
    var activityFollow = true;
    var activityVisibleCount = 0;
    var activityScrollTop = 0;
    var activityPauseThreshold = 24;
    var currentMode = 'human';
    var lineBuffer = '';
    var humanEntries = [];
    var streamUrl = ${JSON.stringify(streamHref)};
    var identifier = ${JSON.stringify(identifier)};

    function setStatus(text, className) {
      if (!status) return;
      status.textContent = text;
      status.className = className;
    }

    function escapeHtml(text) {
      return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;');
    }

    function formatNumber(value) {
      return typeof value === 'number' ? value.toLocaleString() : String(value);
    }

    function summarizeText(value, maxLength) {
      var text = String(value || '').replace(/\\s+/g, ' ').trim();
      if (!text) return '';
      if (text.length <= maxLength) return text;
      return text.slice(0, maxLength - 3) + '...';
    }

    function formatTimestamp(value) {
      if (!value) return '';
      var date = new Date(value);
      if (Number.isNaN(date.getTime())) return String(value);
      return date.toLocaleString();
    }

    function toTitleCase(value) {
      return String(value || '')
        .replace(/[_-]+/g, ' ')
        .replace(/\\s+/g, ' ')
        .trim()
        .replace(/\\b\\w/g, function(char) { return char.toUpperCase(); });
    }

    function prettyJson(value) {
      try {
        return JSON.stringify(value, null, 2);
      } catch (_error) {
        return String(value);
      }
    }

    function parseMaybeJson(value) {
      if (typeof value !== 'string') return value;
      try {
        return JSON.parse(value);
      } catch (_error) {
        return value;
      }
    }

    function extractContentText(content) {
      if (!Array.isArray(content)) return '';
      return content.map(function(part) {
        if (!part || typeof part !== 'object') return '';
        if (typeof part.text === 'string') return part.text;
        if (typeof part.output_text === 'string') return part.output_text;
        if (typeof part.input_text === 'string') return part.input_text;
        return '';
      }).filter(Boolean).join('\\n\\n');
    }

    function summarizeStructuredValue(value, maxLength) {
      var parsed = parseMaybeJson(value);
      if (typeof parsed === 'string') return summarizeText(parsed, maxLength);
      return summarizeText(prettyJson(parsed), maxLength);
    }

    function activeScroller() {
      return currentMode === 'raw' ? rawOutput : humanOutput;
    }

    function shouldStick(el) {
      if (!autoScroll || !el) return false;
      return el.scrollTop + el.clientHeight >= el.scrollHeight - 64;
    }

    function scrollToBottom(el) {
      if (!el) return;
      el.scrollTop = el.scrollHeight;
    }

    function updateEntryCount() {
      if (!countOutput) return;
      var entryCount = humanEntries.length;
      var replyCount = humanEntries.filter(function(entry) { return entry.kind === 'reply'; }).length;
      countOutput.textContent =
        entryCount + (entryCount === 1 ? ' entry' : ' entries') +
        ' · ' +
        replyCount + (replyCount === 1 ? ' reply' : ' replies');
    }

    function setMode(mode) {
      currentMode = mode === 'raw' ? 'raw' : 'human';
      if (humanOutput) humanOutput.classList.toggle('hidden', currentMode !== 'human');
      if (rawOutput) rawOutput.classList.toggle('hidden', currentMode !== 'raw');
      modeButtons.forEach(function(button) {
        if (!(button instanceof HTMLButtonElement)) return;
        var active = button.getAttribute('data-view-mode') === currentMode;
        button.className = active
          ? 'rounded-full bg-clay-900 px-3 py-1 text-xs font-medium text-sand-100'
          : 'rounded-full border border-sand-300 bg-white px-3 py-1 text-xs font-medium text-clay-600 hover:border-sand-400 hover:text-clay-900';
      });
      scrollToBottom(activeScroller());
    }

    function updateFocusToggle() {
      if (!(focusToggle instanceof HTMLButtonElement)) return;
      focusToggle.textContent = 'Focus replies: ' + (replyFocus ? 'on' : 'off');
      focusToggle.className = replyFocus
        ? 'rounded-full border border-clay-900 bg-clay-900 px-3 py-1 text-xs font-medium text-sand-100'
        : 'rounded-full border border-sand-300 bg-white px-3 py-1 text-xs font-medium text-clay-600 hover:border-sand-400 hover:text-clay-900';
    }

    function appendRawText(text) {
      if (!rawOutput) return;
      var stick = shouldStick(rawOutput);
      rawOutput.textContent += text;
      if (stick || currentMode === 'raw') {
        scrollToBottom(rawOutput);
      }
    }

    function toneClasses(tone) {
      if (tone === 'success') return { card: 'border-sage-200 bg-white', badge: 'bg-sage-100 text-sage-700' };
      if (tone === 'warning') return { card: 'border-amber-200 bg-white', badge: 'bg-amber-100 text-amber-700' };
      if (tone === 'error') return { card: 'border-rose-200 bg-white', badge: 'bg-rose-100 text-rose-700' };
      return { card: 'border-sand-200 bg-white', badge: 'bg-sand-200 text-clay-700' };
    }

    function shouldCollapseEntry(entry) {
      if (!replyFocus) return false;
      if (!entry || typeof entry !== 'object') return false;
      if (entry.tone === 'error') return false;
      return entry.kind === 'tool' || entry.kind === 'meta';
    }

    function isPrimaryReplyEntry(entry) {
      return !!entry && entry.kind === 'reply';
    }

    function activityEntries() {
      return humanEntries.filter(function(entry) { return !isPrimaryReplyEntry(entry); });
    }

    function pendingActivityCount() {
      return Math.max(0, activityEntries().length - activityVisibleCount);
    }

    function visibleActivityEntries() {
      var activity = activityEntries();
      var visibleCount = activityFollow ? activity.length : activityVisibleCount;
      return activity.slice(0, visibleCount).reverse();
    }

    function syncActivityVisibility() {
      if (activityFollow) {
        activityVisibleCount = activityEntries().length;
        activityScrollTop = 0;
        return;
      }
      activityVisibleCount = Math.min(activityVisibleCount, activityEntries().length);
    }

    function resumeLatestActivity() {
      activityFollow = true;
      activityVisibleCount = activityEntries().length;
      activityScrollTop = 0;
      renderHumanEntries();
    }

    function createHumanEntryElement(entry, options) {
      options = options || {};
      var tone = toneClasses(entry.tone);
      var element = document.createElement('article');
      var compact = !!options.compact;
      var detailsHtml = entry.details && entry.details.length
        ? '<div class="mt-2 flex flex-wrap gap-2 text-xs text-clay-500">' + entry.details.map(function(detail) {
            return '<span class="rounded-full bg-sand-100 px-2 py-1">' + escapeHtml(detail) + '</span>';
          }).join('') + '</div>'
        : '';
      var prominent = !compact && isPrimaryReplyEntry(entry);
      var muted = entry.kind === 'meta';
      var collapsed = shouldCollapseEntry(entry);
      var previewClassName = compact
        ? 'mt-1 text-xs leading-5 text-clay-500 break-words overflow-hidden'
        : 'mt-1 text-sm text-clay-500';
      var previewAttr = compact
        ? ' data-activity-entry-preview="true" style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;"'
        : '';
      var previewHtml = entry.preview
        ? '<div class="' + previewClassName + '"' + previewAttr + '>' + escapeHtml(entry.preview) + '</div>'
        : '';
      var showBody = !compact || prominent || entry.tone === 'error' || !entry.preview;
      var bodyHtml = showBody && entry.body
        ? '<div class="mt-3 whitespace-pre-wrap ' + (prominent ? 'text-[15px] leading-7 text-clay-800' : compact ? 'text-xs leading-5 text-clay-600' : 'text-sm leading-6 text-clay-700') + '">' + escapeHtml(entry.body) + '</div>'
        : '';
      var codeHtml = entry.code
        ? '<pre class="mt-3 overflow-auto rounded-2xl bg-clay-900/95 ' + (compact ? 'p-2.5' : 'p-3') + ' font-mono text-xs leading-5 text-sand-100">' + escapeHtml(entry.code) + '</pre>'
        : '';
      var headerHtml =
        '<div class="flex flex-wrap items-start justify-between gap-3">' +
          '<div class="min-w-0 flex-1">' +
            '<div class="' + (prominent ? 'text-lg font-semibold text-clay-900' : compact ? 'text-sm font-semibold text-clay-800' : 'text-base font-semibold text-clay-900') + '">' + escapeHtml(entry.title) + '</div>' +
            detailsHtml +
            previewHtml +
          '</div>' +
          '<span class="rounded-full px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide ' + tone.badge + '">' + escapeHtml(entry.badge) + '</span>' +
        '</div>';

      if (collapsed) {
        element.className = 'relative overflow-hidden rounded-2xl border border-sand-200 bg-white p-4 shadow-sm';
        element.innerHTML =
          '<details>' +
            '<summary class="list-none cursor-pointer">' +
              headerHtml +
            '</summary>' +
            '<div class="mt-3 border-t border-sand-100 pt-3">' +
              bodyHtml +
              codeHtml +
            '</div>' +
          '</details>';
        return element;
      }

      element.className =
        'relative overflow-hidden border shadow-sm ' +
        tone.card +
        ' ' +
        (prominent ? 'rounded-3xl p-5' : compact ? 'rounded-2xl p-3.5' : 'rounded-2xl p-4') +
        (compact ? ' bg-white' : muted ? ' opacity-90' : '');
      element.innerHTML = headerHtml + bodyHtml + codeHtml;
      return element;
    }

    function createLaneSection(title, subtitle, entries, options) {
      var section = document.createElement('section');
      section.className = 'min-w-0 ' + ((options && options.sectionClassName) || '');

      var shell = document.createElement('div');
      shell.className = 'rounded-3xl border border-sand-200 bg-white/70 p-4 shadow-sm overflow-hidden ' + ((options && options.shellClassName) || '');
      shell.innerHTML =
        '<div class="flex items-center justify-between gap-3">' +
          '<div>' +
            '<div class="text-sm font-semibold uppercase tracking-[0.18em] text-clay-500">' + escapeHtml(title) + '</div>' +
            '<div class="mt-1 text-sm text-clay-500">' + escapeHtml(subtitle) + '</div>' +
          '</div>' +
          '<span class="rounded-full bg-sand-100 px-2.5 py-1 text-xs font-medium text-clay-600">' + entries.length + '</span>' +
        '</div>';

      var list = document.createElement('div');
      list.className = 'mt-4 space-y-3 overflow-x-hidden pb-1 ' + ((options && options.listClassName) || '');

      if (entries.length === 0) {
        var empty = document.createElement('div');
        empty.className = 'rounded-2xl border border-dashed border-sand-200 bg-sand-50 px-4 py-5 text-sm text-clay-500';
        empty.textContent = options && options.emptyText ? options.emptyText : 'Nothing here yet.';
        list.appendChild(empty);
      } else {
        entries.forEach(function(entry) {
          list.appendChild(createHumanEntryElement(entry, options));
        });
      }

      shell.appendChild(list);
      section.appendChild(shell);
      return section;
    }

    function createActivityLaneSection(entries) {
      var section = document.createElement('section');
      section.className = 'min-w-0 xl:sticky xl:top-0';

      var shell = document.createElement('div');
      shell.className = 'rounded-3xl border border-sand-200 bg-white/70 p-4 shadow-sm xl:max-h-[calc(70vh-2rem)]';

      var pendingCount = pendingActivityCount();
      var statusLabel = activityFollow ? 'Live' : 'Paused';
      var statusClass = activityFollow
        ? 'bg-sage-100 text-sage-700'
        : 'bg-amber-100 text-amber-700';
      var resumeButtonHtml = pendingCount > 0
        ? '<button type="button" data-activity-resume class="rounded-full border border-clay-900 bg-clay-900 px-3 py-1 text-xs font-medium text-sand-100 hover:bg-clay-800">Show latest activity · ' + pendingCount + '</button>'
        : '';

      shell.innerHTML =
        '<div class="flex flex-wrap items-start justify-between gap-3">' +
          '<div>' +
            '<div class="text-sm font-semibold uppercase tracking-[0.18em] text-clay-500">Activity</div>' +
            '<div class="mt-1 text-sm text-clay-500">Planning, tools, progress, and metadata stay out of the main reading path.</div>' +
            '<div class="mt-2 text-xs text-clay-400">Newest stays at the top unless you pause activity tracking.</div>' +
          '</div>' +
          '<div class="flex flex-wrap items-center justify-end gap-2">' +
            '<span class="rounded-full px-2.5 py-1 text-xs font-medium ' + statusClass + '">' + statusLabel + '</span>' +
            '<span class="rounded-full bg-sand-100 px-2.5 py-1 text-xs font-medium text-clay-600">' + entries.length + '</span>' +
            resumeButtonHtml +
          '</div>' +
        '</div>';

      var list = document.createElement('div');
      list.className = 'mt-4 space-y-3 xl:max-h-[calc(70vh-10rem)] xl:overflow-auto xl:pr-1';
      list.setAttribute('data-activity-list', 'true');

      if (entries.length === 0) {
        var empty = document.createElement('div');
        empty.className = 'rounded-2xl border border-dashed border-sand-200 bg-sand-50 px-4 py-5 text-sm text-clay-500';
        empty.textContent = 'No background activity yet.';
        list.appendChild(empty);
      } else {
        entries.forEach(function(entry) {
          list.appendChild(createHumanEntryElement(entry, { compact: true }));
        });
      }

      shell.appendChild(list);
      section.appendChild(shell);
      return section;
    }

    function hydrateFocusedActivityRail() {
      if (!humanOutput) return;
      var activityList = humanOutput.querySelector('[data-activity-list]');
      if (activityList instanceof HTMLElement) {
        activityList.scrollTop = activityFollow ? 0 : activityScrollTop;
        activityList.addEventListener('scroll', function() {
          activityScrollTop = activityList.scrollTop;
          if (activityFollow && activityList.scrollTop > activityPauseThreshold) {
            activityFollow = false;
            activityVisibleCount = activityEntries().length;
            activityScrollTop = activityList.scrollTop;
            renderHumanEntries();
            return;
          }
          if (!activityFollow && pendingActivityCount() === 0 && activityList.scrollTop <= activityPauseThreshold) {
            activityFollow = true;
            activityVisibleCount = activityEntries().length;
            activityScrollTop = 0;
            renderHumanEntries();
          }
        }, { passive: true });
      }

      var resumeButton = humanOutput.querySelector('[data-activity-resume]');
      if (resumeButton instanceof HTMLButtonElement) {
        resumeButton.addEventListener('click', function() {
          resumeLatestActivity();
        });
      }
    }

    function renderFocusedHumanEntries() {
      if (!humanOutput) return;
      syncActivityVisibility();
      var replies = humanEntries.filter(isPrimaryReplyEntry);
      var activity = visibleActivityEntries();
      var layout = document.createElement('div');
      layout.className = 'grid items-start gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(320px,0.9fr)]';

      layout.appendChild(createLaneSection(
        'Replies',
        'Actual assistant output stays here. The main reply stream keeps its own vertical space.',
        replies,
        { compact: false, emptyText: 'Waiting for the first assistant reply.' }
      ));
      layout.appendChild(createActivityLaneSection(activity));

      humanOutput.appendChild(layout);
      hydrateFocusedActivityRail();
    }

    function renderHumanEntries() {
      if (!humanOutput) return;
      var stick = shouldStick(humanOutput);
      humanOutput.innerHTML = '';
      if (replyFocus) {
        renderFocusedHumanEntries();
      } else {
        var flow = document.createElement('div');
        flow.className = 'space-y-3';
        humanEntries.forEach(function(entry) {
          flow.appendChild(createHumanEntryElement(entry));
        });
        humanOutput.appendChild(flow);
      }
      updateEntryCount();
      if (stick || currentMode === 'human') {
        scrollToBottom(humanOutput);
      }
    }

    function appendHumanEntry(entry) {
      humanEntries.push(entry);
      renderHumanEntries();
    }

    function makeSystemEntry(title, body, tone) {
      return {
        title: title,
        body: body,
        badge: 'system',
        details: [formatTimestamp(Date.now())],
        preview: summarizeText(body, 160),
        tone: tone || 'neutral',
        kind: 'system',
        code: '',
      };
    }

    function humanizeEventMessage(payload, timestamp) {
      var eventType = payload && payload.type ? String(payload.type) : 'event';
      var details = [];
      if (timestamp) details.push(timestamp);
      if (payload && payload.phase) details.push(String(payload.phase));

      if (eventType === 'task_started') {
        if (payload && payload.turn_id) details.push(String(payload.turn_id));
        return {
          title: 'Task started',
          body: 'Model context window: ' + formatNumber(payload && payload.model_context_window ? payload.model_context_window : 0),
          badge: 'event_msg',
          details: details,
          preview: 'Context window ' + formatNumber(payload && payload.model_context_window ? payload.model_context_window : 0),
          tone: 'success',
          kind: 'progress',
          code: '',
        };
      }

      if (eventType === 'agent_message') {
        return {
          title: 'Agent update',
          body: payload && payload.message ? String(payload.message) : 'Agent message emitted.',
          badge: 'event_msg',
          details: details,
          preview: summarizeText(payload && payload.message ? payload.message : 'Agent message emitted.', 160),
          tone: 'success',
          kind: 'activity',
          code: '',
        };
      }

      if (eventType === 'token_count') {
        var totalUsage = payload && payload.info && payload.info.total_token_usage ? payload.info.total_token_usage : null;
        return {
          title: 'Token usage updated',
          body: totalUsage
            ? 'Total ' + formatNumber(totalUsage.total_tokens) + ' tokens · input ' + formatNumber(totalUsage.input_tokens) + ' · cached ' + formatNumber(totalUsage.cached_input_tokens || 0) + ' · output ' + formatNumber(totalUsage.output_tokens)
            : 'Token usage updated.',
          badge: 'event_msg',
          details: details,
          preview: totalUsage
            ? 'Total ' + formatNumber(totalUsage.total_tokens) + ' · output ' + formatNumber(totalUsage.output_tokens)
            : 'Token usage updated.',
          tone: 'warning',
          kind: 'meta',
          code: totalUsage ? prettyJson(totalUsage) : prettyJson(payload),
        };
      }

      return {
        title: toTitleCase(eventType),
        body: payload && typeof payload.message === 'string' ? payload.message : '',
        badge: 'event_msg',
        details: details,
        preview: summarizeText(payload && typeof payload.message === 'string' ? payload.message : prettyJson(payload), 160),
        tone: 'neutral',
        kind: 'meta',
        code: prettyJson(payload),
      };
    }

    function humanizeResponseItem(payload, timestamp) {
      var itemType = payload && payload.type ? String(payload.type) : 'response';
      var details = [];
      if (timestamp) details.push(timestamp);
      if (payload && payload.role) details.push(String(payload.role));
      if (payload && payload.phase) details.push(String(payload.phase));

      if (itemType === 'message') {
        return {
          title: toTitleCase((payload && payload.role) || 'assistant') + ' message',
          body: extractContentText(payload && payload.content) || 'Message item emitted.',
          badge: 'response_item',
          details: details,
          preview: summarizeText(extractContentText(payload && payload.content) || 'Message item emitted.', 180),
          tone: payload && payload.role === 'assistant' ? 'success' : 'neutral',
          kind: payload && payload.role === 'assistant' ? 'reply' : 'activity',
          code: '',
        };
      }

      if (itemType === 'function_call') {
        if (payload && payload.call_id) details.push(String(payload.call_id));
        return {
          title: 'Tool call: ' + ((payload && payload.name) || 'unknown'),
          body: 'Tool invocation requested.',
          badge: 'response_item',
          details: details,
          preview: summarizeStructuredValue(payload && payload.arguments, 180) || 'Tool invocation requested.',
          tone: 'warning',
          kind: 'tool',
          code: prettyJson(parseMaybeJson(payload && payload.arguments)),
        };
      }

      if (itemType === 'function_call_output') {
        if (payload && payload.call_id) details.push(String(payload.call_id));
        return {
          title: 'Tool output',
          body: 'Tool call completed.',
          badge: 'response_item',
          details: details,
          preview: summarizeStructuredValue(payload && payload.output, 180) || 'Tool call completed.',
          tone: 'neutral',
          kind: 'tool',
          code: typeof (payload && payload.output) === 'string' ? payload.output : prettyJson(payload && payload.output),
        };
      }

      if (itemType === 'reasoning') {
        var summary = Array.isArray(payload && payload.summary)
          ? payload.summary.map(function(item) {
              if (!item || typeof item !== 'object') return '';
              if (typeof item.text === 'string') return item.text;
              return '';
            }).filter(Boolean).join('\\n')
          : '';
        return {
          title: 'Reasoning updated',
          body: summary || 'Encrypted reasoning content updated.',
          badge: 'response_item',
          details: details,
          preview: summarizeText(summary || 'Encrypted reasoning content updated.', 180),
          tone: 'neutral',
          kind: 'meta',
          code: '',
        };
      }

      return {
        title: toTitleCase(itemType),
        body: '',
        badge: 'response_item',
        details: details,
        preview: summarizeText(prettyJson(payload), 180),
        tone: 'neutral',
        kind: 'meta',
        code: prettyJson(payload),
      };
    }

    function renderHumanEntry(record, rawLine) {
      if (!record || typeof record !== 'object') {
        return { title: 'Unparsed line', body: rawLine, badge: 'raw', details: [], preview: summarizeText(rawLine, 180), tone: 'error', kind: 'meta', code: '' };
      }

      var timestamp = formatTimestamp(record.timestamp || (record.payload && record.payload.timestamp));

      if (record.type === 'session_meta') {
        var payload = record.payload || {};
        var details = [];
        if (timestamp) details.push(timestamp);
        if (payload.model_provider) details.push(String(payload.model_provider));
        if (payload.source) details.push(String(payload.source));
        if (payload.cli_version) details.push('CLI ' + payload.cli_version);
        return {
          title: 'Session started',
          body: payload.cwd ? 'Workspace: ' + payload.cwd : 'Session metadata received.',
          badge: 'session_meta',
          details: details,
          preview: summarizeText(payload.cwd ? 'Workspace: ' + payload.cwd : 'Session metadata received.', 180),
          tone: 'success',
          kind: 'meta',
          code: prettyJson({
            id: payload.id,
            cwd: payload.cwd,
            originator: payload.originator,
            model_provider: payload.model_provider,
          }),
        };
      }

      if (record.type === 'event_msg') return humanizeEventMessage(record.payload || {}, timestamp);
      if (record.type === 'response_item') return humanizeResponseItem(record.payload || {}, timestamp);

      if (record.type === 'turn_context') {
        return {
          title: 'Turn context',
          body: 'Turn context updated.',
          badge: 'turn_context',
          details: timestamp ? [timestamp] : [],
          preview: 'Turn context updated.',
          tone: 'neutral',
          kind: 'meta',
          code: prettyJson(record.payload || record),
        };
      }

      return {
        title: toTitleCase(record.type || 'jsonl event'),
        body: '',
        badge: String(record.type || 'jsonl'),
        details: timestamp ? [timestamp] : [],
        preview: summarizeText(prettyJson(record.payload || record), 180),
        tone: 'neutral',
        kind: 'meta',
        code: prettyJson(record.payload || record),
      };
    }

    function processJsonlLine(line) {
      if (!line || !line.trim()) return;
      try {
        appendHumanEntry(renderHumanEntry(JSON.parse(line), line));
      } catch (_error) {
        appendHumanEntry({ title: 'Unparsed line', body: line, badge: 'raw', details: [], preview: summarizeText(line, 180), tone: 'error', kind: 'meta', code: '' });
      }
    }

    function handleChunk(text) {
      appendRawText(text);
      lineBuffer += text;
      var lines = lineBuffer.split(/\\r?\\n/);
      lineBuffer = lines.pop() || '';
      lines.forEach(processJsonlLine);
    }

    function flushBufferedLine() {
      if (!lineBuffer.trim()) return;
      processJsonlLine(lineBuffer);
      lineBuffer = '';
    }

    function appendSystemNotice(title, body, tone) {
      appendHumanEntry(makeSystemEntry(title, body, tone));
      appendRawText('\\n[' + title.toLowerCase() + '] ' + body + '\\n');
    }

    setMode('human');
    updateFocusToggle();
    updateEntryCount();

    modeButtons.forEach(function(button) {
      if (!(button instanceof HTMLButtonElement)) return;
      button.addEventListener('click', function() {
        setMode(button.getAttribute('data-view-mode') || 'human');
      });
    });

    if (toggle) {
      toggle.addEventListener('click', function() {
        autoScroll = !autoScroll;
        toggle.textContent = 'Auto-scroll: ' + (autoScroll ? 'on' : 'off');
        if (autoScroll) scrollToBottom(activeScroller());
      });
    }

    if (focusToggle) {
      focusToggle.addEventListener('click', function() {
        replyFocus = !replyFocus;
        updateFocusToggle();
        renderHumanEntries();
      });
    }

    if (stopButton) {
      stopButton.addEventListener('click', async function() {
        if (!window.confirm('Stop running agent ' + identifier + '?')) return;
        stopButton.disabled = true;
        stopButton.textContent = 'Stopping...';
        try {
          var response = await fetch('/api/v1/stop', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier: identifier }),
          });
          var body = await response.json().catch(function() { return {}; });
          if (!response.ok) throw new Error(body.error || ('HTTP ' + response.status));
          appendSystemNotice('Stop requested', 'The running agent was asked to stop.', 'warning');
          setStatus(
            'stopping',
            'rounded-full bg-amber-100 px-3 py-1 text-xs font-medium uppercase tracking-wide text-amber-700'
          );
        } catch (error) {
          stopButton.disabled = false;
          stopButton.textContent = 'Stop agent';
          appendSystemNotice('Stop failed', (error && error.message) || String(error), 'error');
        }
      });
    }

    async function startStream() {
      setStatus(
        'connecting',
        'rounded-full bg-sand-200 px-3 py-1 text-xs font-medium uppercase tracking-wide text-clay-600'
      );

      try {
        var response = await fetch(streamUrl, { cache: 'no-store' });
        if (!response.ok || !response.body) throw new Error('HTTP ' + response.status);

        setStatus(
          'live',
          'rounded-full bg-sage-100 px-3 py-1 text-xs font-medium uppercase tracking-wide text-sage-600'
        );

        var reader = response.body.getReader();
        var decoder = new TextDecoder();
        while (true) {
          var result = await reader.read();
          if (result.done) break;
          handleChunk(decoder.decode(result.value, { stream: true }));
        }

        flushBufferedLine();
        appendHumanEntry(makeSystemEntry('Stream closed', 'No more jsonl lines are being produced.', 'neutral'));
        appendRawText('\\n[stream closed]\\n');
        setStatus(
          'closed',
          'rounded-full bg-sand-200 px-3 py-1 text-xs font-medium uppercase tracking-wide text-clay-600'
        );
      } catch (error) {
        appendHumanEntry(makeSystemEntry('Stream error', (error && error.message) || String(error), 'error'));
        appendRawText('\\n[stream error] ' + ((error && error.message) || String(error)) + '\\n');
        setStatus(
          'error',
          'rounded-full bg-rose-100 px-3 py-1 text-xs font-medium uppercase tracking-wide text-rose-600'
        );
      }
    }

    startStream();
  })();
  </script>
</body>
</html>`;
}

/** Escape HTML entities to prevent XSS */
function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

/** Format large numbers with locale separators */
function fmt(n: number): string {
  return n.toLocaleString();
}

/** Map agent state to Tailwind badge classes */
export function stateBadgeClass(state: string): string {
  const s = state.toLowerCase();
  if (s === 'error' || s === 'failed') return 'bg-rose-50 text-rose-600 border border-rose-200';
  if (s === 'waiting' || s === 'stalled') return 'bg-amber-50 text-amber-600 border border-amber-200';
  if (s === 'done' || s === 'completed') return 'bg-emerald-50 text-emerald-600 border border-emerald-200';
  return 'bg-ember-50 text-ember-600 border border-ember-200';
}

/** Format seconds into human-readable uptime */
function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return (h > 0 ? `${h}h ` : '') + `${m}m ${s}s`;
}

/** Sum a specific tokenUsage field across all running entries */
function sumField(running: SnapshotRunningEntry[], field: 'cacheReadInputTokens' | 'cacheCreationInputTokens'): number {
  return running.reduce((sum, r) => sum + (r.tokenUsage[field] ?? 0), 0);
}

/** Compute total cost from running entries */
function computeCostFromRunning(running: SnapshotRunningEntry[]): number {
  return running.reduce((sum, r) => sum + (r.tokenUsage.costUsd ?? 0), 0);
}

function codexJsonlHref(identifier: string): string {
  return `/api/v1/codex-jsonl?identifier=${encodeURIComponent(identifier)}&follow=1`;
}

function codexViewerHref(identifier: string): string {
  return `/codex-jsonl/view?identifier=${encodeURIComponent(identifier)}`;
}

function stopButtonHtml(identifier: string): string {
  return `<button class="rounded-full border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-600 transition hover:border-rose-300 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60" type="button" data-stop-identifier="${esc(identifier)}">Stop</button>`;
}
