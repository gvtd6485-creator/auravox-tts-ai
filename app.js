/* ==========================================================================
   AuraVox AI — Interactive Studio Controller
   ========================================================================== */
(function () {
  const E = window.AuraVoxEngine;
  if (!E) return;

  const PRESETS = {
    intro: "Hello! My name is Md Arman, studying AI & ML at NST Pune (2026). On 29th Nov, Dr. Rao paid $5.50 and ₹1,250 for 3 neural TTS books at 10:30 AM! [pause 350ms] Visit github.com/gvtd6485-creator to explore.",
    dialogue: "[Speaker A]: Welcome to AuraVox AI Studio! Have you seen how multi-speaker synthesis works?\n[Speaker B]: Yes! Each speaker can use a completely distinct neural voice, pitch, and *emphasis* while inspecting all 5 pipeline stages.",
    neural: "Neural TTS models like Tacotron 2, VITS, and HiFi-GAN convert normalized text and phonemes into *rich* 22,050 Hz acoustic waveforms in real time.",
    news: "Breaking tech update: AI inference speeds on custom hardware crossed 760 tokens per second in 2026, enabling instant conversational voice assistants worldwide.",
    question: "Is this an expressive question? Yes, it truly is! Listen to how the pitch contour rises at the end.",
    numbers: "Invoice summary: On 1st Jan 2026 at 09:05 AM, order #42 totaled $149.99 & ₹3,500 after a 15.5% student discount.",
    story: "Under the midnight aurora, the quiet studio hummed softly. [pause 450ms] Every frequency band glowed like starlight across the spectrogram.",
    twister: "Six sleek swans swam swiftly southwards, shaping crisp sibilants and smooth voiced transitions."
  };

  const state = {
    mode: 'single', // 'single' | 'dialogue'
    emotion: 'neutral',
    notation: 'arpa', // 'arpa' | 'ipa'
    cmap: 'aurora',
    vFilter: 'all',
    voices: [],
    pipeline: null,
    pcmData: null,
    audioCtx: null,
    srcNode: null,
    playingB: false,
    pausedB: false,
    loopB: false,
    playOffsetSec: 0,
    playStartCtxTime: 0,
    rafId: null,
    customDict: JSON.parse(localStorage.getItem('auravox_dict') || '{"NST":"Newton School of Technology"}'),
    history: JSON.parse(localStorage.getItem('auravox_history') || '[]')
  };

  const $ = (id) => document.getElementById(id);
  const scriptInput = $('scriptInput');

  function showToast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(state._toastTimer);
    state._toastTimer = setTimeout(() => t.classList.remove('show'), 2300);
  }

  /* ------------------------------------------------------------------------
     Theme & Drawers
     ------------------------------------------------------------------------ */
  const savedTheme = localStorage.getItem('auravox_theme') || 'dark';
  document.documentElement.setAttribute('data-theme', savedTheme);
  $('themeToggleBtn').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('auravox_theme', next);
    renderCanvases();
    showToast(`Theme: ${next === 'dark' ? 'Cosmic Obsidian' : 'Crisp Light'}`);
  });

  function renderDictList() {
    const keys = Object.keys(state.customDict);
    $('dictCount').textContent = keys.length;
    const list = $('dictList');
    list.innerHTML = keys.length
      ? keys.map((k) => `<div class="dict-row"><span><code>${k}</code> → <strong>${state.customDict[k]}</strong></span><button type="button" class="btn btn-ghost btn-sm" data-del-dict="${k}">Remove</button></div>`).join('')
      : '<p class="muted-tag">No custom rules yet.</p>';
    list.querySelectorAll('[data-del-dict]').forEach((btn) => {
      btn.addEventListener('click', () => {
        delete state.customDict[btn.getAttribute('data-del-dict')];
        localStorage.setItem('auravox_dict', JSON.stringify(state.customDict));
        renderDictList();
        runPipeline();
      });
    });
  }

  $('dictOpenBtn').addEventListener('click', () => $('dictModal').classList.remove('hidden'));
  $('closeDictBtn').addEventListener('click', () => $('dictModal').classList.add('hidden'));
  $('addDictBtn').addEventListener('click', () => {
    const w = $('dictWordInput').value.trim();
    const r = $('dictReplaceInput').value.trim();
    if (!w || !r) return;
    state.customDict[w] = r;
    localStorage.setItem('auravox_dict', JSON.stringify(state.customDict));
    $('dictWordInput').value = '';
    $('dictReplaceInput').value = '';
    renderDictList();
    runPipeline();
    showToast(`Added lexicon rule: ${w} → ${r}`);
  });

  function saveHistory(engineLabel) {
    const text = scriptInput.value.trim();
    if (!text) return;
    const entry = {
      id: Date.now(),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      engine: engineLabel,
      emotion: state.emotion,
      text: text.slice(0, 260)
    };
    state.history = [entry, ...state.history.filter((h) => h.text !== entry.text)].slice(0, 15);
    localStorage.setItem('auravox_history', JSON.stringify(state.history));
    renderHistory();
  }

  function renderHistory() {
    $('historyCount').textContent = state.history.length;
    const box = $('historyList');
    box.innerHTML = state.history.length
      ? state.history.map((h) => `<div class="hist-item" data-hid="${h.id}"><div class="hist-meta">${h.time} • ${h.engine} • ${h.emotion}</div><div class="hist-text">${h.text.replace(/</g, '&lt;')}</div></div>`).join('')
      : '<p class="muted-tag">No generations saved yet. Click Speak or Play Studio DSP!</p>';
    box.querySelectorAll('.hist-item').forEach((el) => {
      el.addEventListener('click', () => {
        const found = state.history.find((h) => String(h.id) === el.getAttribute('data-hid'));
        if (found) {
          scriptInput.value = found.text;
          $('historyDrawer').classList.add('hidden');
          runPipeline();
          showToast('Loaded script from history');
        }
      });
    });
  }

  $('historyToggleBtn').addEventListener('click', () => $('historyDrawer').classList.toggle('hidden'));
  $('closeHistoryBtn').addEventListener('click', () => $('historyDrawer').classList.add('hidden'));
  $('clearHistoryBtn').addEventListener('click', () => {
    state.history = [];
    localStorage.removeItem('auravox_history');
    renderHistory();
  });

  /* ------------------------------------------------------------------------
     Browser Neural Voices (Searchable + Filterable)
     ------------------------------------------------------------------------ */
  function populateVoices() {
    if (!('speechSynthesis' in window)) return;
    const all = window.speechSynthesis.getVoices();
    state.voices = all;
    const q = $('voiceSearchInput').value.trim().toLowerCase();
    const filtered = all.filter((v) => {
      const matchQ = !q || v.name.toLowerCase().includes(q) || v.lang.toLowerCase().includes(q);
      if (!matchQ) return false;
      if (state.vFilter === 'en') return v.lang.toLowerCase().startsWith('en');
      if (state.vFilter === 'in') return v.lang.toLowerCase().includes('-in') || v.lang.toLowerCase().startsWith('hi');
      if (state.vFilter === 'online') return v.localService === false;
      return true;
    });

    $('voiceCountBadge').textContent = `(${filtered.length}/${all.length})`;
    const selA = $('voiceSelectA');
    const selB = $('voiceSelectB');
    const prevA = selA.value;
    const prevB = selB.value;

    const optionsHtml = filtered.length
      ? filtered.map((v) => `<option value="${v.name}">${v.name} — ${v.lang}${v.localService === false ? ' (neural)' : ''}</option>`).join('')
      : '<option value="">No voices match filter</option>';

    selA.innerHTML = optionsHtml;
    selB.innerHTML = optionsHtml;

    if (prevA && filtered.some((v) => v.name === prevA)) selA.value = prevA;
    else {
      const preferred = filtered.find((v) => /Google UK English Female|Samantha|Daniel|Rishi/i.test(v.name)) || filtered[0];
      if (preferred) selA.value = preferred.name;
    }
    if (prevB && filtered.some((v) => v.name === prevB)) selB.value = prevB;
    else if (filtered.length > 1) selB.value = filtered[1].name;
  }

  if ('speechSynthesis' in window) {
    populateVoices();
    window.speechSynthesis.onvoiceschanged = populateVoices;
  }
  $('voiceSearchInput').addEventListener('input', populateVoices);
  document.querySelectorAll('#voiceFilterGroup .mini-filter').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#voiceFilterGroup .mini-filter').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.vFilter = btn.getAttribute('data-vfilter');
      populateVoices();
    });
  });

  /* ------------------------------------------------------------------------
     Pipeline Execution & Stage Rendering
     ------------------------------------------------------------------------ */
  let synthTimer = null;
  function runPipeline() {
    const raw = scriptInput.value || '';
    $('charLimitText').textContent = `${raw.length} / 3000`;

    const norm = E.normalizeText(raw, state.customDict);
    const g2p = E.graphemeToPhoneme(norm.segments.map((s) => s.marked).join(' '), state.customDict);
    const prosody = E.planProsody(g2p.flatPhonemes, {
      timbre: $('timbreSelect').value,
      emotion: state.emotion,
      rate: Number($('rateSlider').value),
      pitch: Number($('pitchSlider').value),
      rawText: raw
    });

    state.pipeline = { norm, g2p, prosody };

    const wordCount = norm.spokenText ? norm.spokenText.split(/\s+/).length : 0;
    const durSec = (prosody.totalMs / 1000).toFixed(1);
    $('liveStats').textContent = `${raw.length} chars • ${wordCount} words • ${g2p.flatPhonemes.length} phonemes • ~${durSec} s`;

    // Reader word spans
    const words = norm.spokenText ? norm.spokenText.split(/\s+/) : [];
    $('readerBox').innerHTML = words.length
      ? words.map((w, i) => `<span class="reader-word" data-widx="${i}">${w.replace(/</g, '&lt;')}</span>`).join(' ')
      : '<span class="muted-tag">Type something above to preview word-synced speech...</span>';

    // Stage 1
    $('normRaw').textContent = raw;
    $('normSpoken').innerHTML = norm.spokenHtml || '<span class="muted-tag">—</span>';
    $('normBadge').textContent = `${norm.rules.length} rule${norm.rules.length === 1 ? '' : 's'} applied`;
    $('normRules').innerHTML = norm.rules.length
      ? norm.rules.slice(0, 18).map((r) => `<span class="rule-pill"><b>${r.cat}</b> ${r.before.replace(/</g, '&lt;')} → ${r.after.replace(/</g, '&lt;')}</span>`).join('')
      : '<span class="muted-tag">No special tokens expanded — plain lexical input.</span>';

    // Stage 2
    renderG2P(g2p);

    // Stage 3 Duration Track
    const f0s = prosody.timeline.filter((p) => p.code !== 'PAU').map((p) => p.f0);
    const minF0 = f0s.length ? Math.min(...f0s) : 0;
    const maxF0 = f0s.length ? Math.max(...f0s) : 0;
    $('prosodyBadge').textContent = `F0 Range: ${minF0}–${maxF0} Hz`;
    renderDurationTrack(prosody);

    clearTimeout(synthTimer);
    synthTimer = setTimeout(() => {
      state.pcmData = E.synthesizePCM(prosody, {
        warmth: Number($('warmthSlider').value),
        reverb: Number($('reverbSlider').value),
        vibrato: Number($('vibratoSlider').value)
      });
      $('waveStats').textContent = `${(state.pcmData.pcm.length / E.SAMPLE_RATE).toFixed(2)} s • ${state.pcmData.pcm.length.toLocaleString()} samples`;
      renderCanvases();
    }, 60);
  }

  function renderG2P(g2p) {
    const colors = { vowel: 'ph-vowel', diphthong: 'ph-diphthong', stop: 'ph-stop', fricative: 'ph-fricative', affricate: 'ph-affricate', nasal: 'ph-nasal', liquid: 'ph-liquid', pause: 'ph-nasal' };
    $('g2pGrid').innerHTML = g2p.wordCards.slice(0, 90).map((wc) => {
      const icon = wc.source === 'lexicon' ? '★' : wc.source === 'custom' ? '📘' : wc.source === 'pause' || wc.source === 'punct' ? '⏸' : '⚙';
      const chips = wc.phonemes.map((code) => {
        const def = E.PHONEMES[code] || E.PHONEMES.AH;
        const label = state.notation === 'ipa' ? def.ipa : code;
        return `<span class="ph-chip ${colors[def.cat] || ''}">${label}</span>`;
      }).join('');
      return `<div class="g2p-word"><div class="g2p-wtop"><span>${wc.word.replace(/</g, '&lt;')}</span><span title="${wc.source}">${icon}</span></div><div class="g2p-phons">${chips}</div></div>`;
    }).join('');
  }

  function renderDurationTrack(prosody) {
    const catColors = { vowel: '#2dd4bf', diphthong: '#a78bfa', stop: '#f472b6', fricative: '#fbbf24', affricate: '#fb7185', nasal: '#38bdf8', liquid: '#a3e635', pause: '#475569' };
    $('durationTrack').innerHTML = prosody.timeline.slice(0, 140).map((item) => {
      const w = Math.max(14, Math.round(item.durMs * 0.28));
      const label = state.notation === 'ipa' ? item.def.ipa : item.code;
      return `<div class="dur-block" style="width:${w}px;background:${catColors[item.def.cat] || '#2dd4bf'}" title="${item.word}: ${label} • ${item.durMs} ms">${label}</div>`;
    }).join('');
  }

  /* ------------------------------------------------------------------------
     Canvases: F0 Pitch Contour, Mel-Spectrogram & Waveform Scrubber
     ------------------------------------------------------------------------ */
  function renderCanvases(playRatio) {
    if (!state.pipeline) return;
    drawPitchCanvas(playRatio);
    drawSpecCanvas(playRatio);
    drawWaveCanvas(playRatio);
  }

  function sizeCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(300, Math.round(rect.width * dpr));
    const h = Math.round((Number(canvas.getAttribute('height')) || 150) * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return { ctx: canvas.getContext('2d'), w, h, dpr };
  }

  function drawPitchCanvas(playRatio) {
    const { ctx, w, h, dpr } = sizeCanvas($('pitchCanvas'));
    ctx.clearRect(0, 0, w, h);
    const tl = state.pipeline.prosody.timeline;
    if (!tl.length) return;

    // Grid lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    [70, 120, 170, 220].forEach((hz) => {
      const y = h - ((hz - 55) / 210) * (h - 20 * dpr) - 10 * dpr;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    });

    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#2dd4bf'); grad.addColorStop(0.5, '#38bdf8'); grad.addColorStop(1, '#a78bfa');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.6 * dpr;
    ctx.beginPath();
    tl.forEach((p, idx) => {
      const x = ((p.startMs + p.durMs / 2) / Math.max(1, state.pipeline.prosody.totalMs)) * w;
      const y = h - ((Math.min(260, Math.max(60, p.f0)) - 55) / 210) * (h - 20 * dpr) - 10 * dpr;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    if (typeof playRatio === 'number') {
      const px = playRatio * w;
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
    }
  }

  function cmapColor(val, mapName) {
    const v = Math.min(1, Math.max(0, val));
    if (mapName === 'magma') {
      return `rgb(${Math.round(v * 252)}, ${Math.round(Math.pow(v, 2) * 165)}, ${Math.round(50 + Math.sin(v * Math.PI) * 150)})`;
    }
    if (mapName === 'cyber') {
      return `rgb(${Math.round(v * 60)}, ${Math.round(v * 220)}, ${Math.round(40 + v * 215)})`;
    }
    // Aurora
    const r = Math.round(14 + Math.pow(v, 1.8) * 145);
    const g = Math.round(18 + v * 210);
    const b = Math.round(38 + Math.sin(v * Math.PI * 0.85) * 205);
    return `rgb(${r},${g},${b})`;
  }

  function drawSpecCanvas(playRatio) {
    const canvas = $('specCanvas');
    const { ctx, w, h, dpr } = sizeCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    if (!state.pcmData) return;
    const spec = state.pcmData.melSpec;
    const nf = spec.length;
    const bw = Math.max(1, w / nf);
    const bh = h / 80;
    for (let f = 0; f < nf; f++) {
      const x = (f / nf) * w;
      const bands = spec[f];
      for (let b = 0; b < 80; b++) {
        ctx.fillStyle = cmapColor(bands[b], state.cmap);
        ctx.fillRect(x, h - (b + 1) * bh, bw + 0.8, bh + 0.6);
      }
    }
    if (typeof playRatio === 'number') {
      const px = playRatio * w;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
    }
  }

  function drawWaveCanvas(playRatio) {
    const { ctx, w, h, dpr } = sizeCanvas($('waveCanvas'));
    ctx.clearRect(0, 0, w, h);
    if (!state.pcmData) return;
    const pcm = state.pcmData.pcm;
    const step = Math.max(1, Math.floor(pcm.length / w));
    const mid = h / 2;

    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#2dd4bf'); grad.addColorStop(0.5, '#38bdf8'); grad.addColorStop(1, '#8b5cf6');
    ctx.fillStyle = grad;

    for (let x = 0; x < w; x++) {
      let min = 1, max = -1;
      const start = Math.floor((x / w) * pcm.length);
      for (let j = 0; j < step && start + j < pcm.length; j += Math.max(1, Math.floor(step / 8))) {
        const s = pcm[start + j];
        if (s < min) min = s;
        if (s > max) max = s;
      }
      const y1 = mid - max * mid * 0.88;
      const y2 = mid - min * mid * 0.88;
      ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }

    if (typeof playRatio === 'number') {
      const px = playRatio * w;
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.2 * dpr;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
    }
  }

  // Hover inspection on Mel-Spectrogram
  const specCanvas = $('specCanvas');
  specCanvas.addEventListener('mousemove', (e) => {
    if (!state.pcmData || !state.pipeline) return;
    const rect = specCanvas.getBoundingClientRect();
    const rx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const ry = Math.min(1, Math.max(0, 1 - (e.clientY - rect.top) / rect.height));
    const frameIdx = Math.min(state.pcmData.melSpec.length - 1, Math.floor(rx * state.pcmData.melSpec.length));
    const bandIdx = Math.min(79, Math.floor(ry * 80));
    const hz = Math.round(80 * Math.pow(8000 / 80, bandIdx / 79));
    const energy = state.pcmData.melSpec[frameIdx][bandIdx];
    const db = Math.round(-60 + energy * 58);
    const tMs = frameIdx * 10;
    const ph = state.pipeline.prosody.timeline.find((p) => tMs >= p.startMs && tMs <= p.endMs);
    const tt = $('specTooltip');
    tt.classList.remove('hidden');
    tt.textContent = `${(tMs / 1000).toFixed(2)}s • ${hz} Hz • ${db} dB • ${ph ? ph.code : '—'}`;
    tt.style.left = Math.min(rect.width - 170, Math.max(8, e.clientX - rect.left + 12)) + 'px';
    tt.style.top = Math.max(8, e.clientY - rect.top - 28) + 'px';
  });
  specCanvas.addEventListener('mouseleave', () => $('specTooltip').classList.add('hidden'));

  /* ------------------------------------------------------------------------
     Engine A Playback (Browser Neural Voices + Dialogue + A/B Compare)
     ------------------------------------------------------------------------ */
  function speakSegments(segments, voiceOverrideName) {
    if (!('speechSynthesis' in window)) {
      showToast('Web Speech API unsupported in this browser — use Engine B!');
      return;
    }
    window.speechSynthesis.cancel();
    const rate = Number($('rateSlider').value);
    const pitch = Number($('pitchSlider').value);
    const vol = Number($('volSlider').value);
    const allWordEls = document.querySelectorAll('.reader-word');
    let wordCursor = 0;

    segments.forEach((seg, sIdx) => {
      if (!seg.text) return;
      const utt = new SpeechSynthesisUtterance(seg.text);
      const targetName = voiceOverrideName || (seg.speaker === 'B' ? $('voiceSelectB').value : $('voiceSelectA').value);
      const vObj = state.voices.find((v) => v.name === targetName);
      if (vObj) utt.voice = vObj;
      utt.rate = rate;
      utt.pitch = seg.speaker === 'B' ? Math.max(0.5, pitch * 0.9) : pitch;
      utt.volume = vol;

      const segWords = seg.text.split(/\s+/);
      const startWordIdx = wordCursor;
      wordCursor += segWords.length;

      utt.onboundary = (ev) => {
        if (ev.name !== 'word') return;
        const upTo = seg.text.slice(0, ev.charIndex).trim();
        const localIdx = upTo ? upTo.split(/\s+/).length : 0;
        allWordEls.forEach((el) => el.classList.remove('active'));
        const targetEl = allWordEls[startWordIdx + localIdx];
        if (targetEl) targetEl.classList.add('active');
      };
      if (sIdx === segments.length - 1) {
        utt.onend = () => allWordEls.forEach((el) => el.classList.remove('active'));
      }
      window.speechSynthesis.speak(utt);
    });
  }

  $('speakBtn').addEventListener('click', () => {
    if (!state.pipeline) return;
    speakSegments(state.pipeline.norm.segments);
    saveHistory('Neural A');
  });

  $('pauseSpeechBtn').addEventListener('click', () => {
    if (!('speechSynthesis' in window)) return;
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      $('pauseSpeechBtn').textContent = '❚❚ Pause';
    } else if (window.speechSynthesis.speaking) {
      window.speechSynthesis.pause();
      $('pauseSpeechBtn').textContent = '▶ Resume';
    }
  });

  $('stopSpeechBtn').addEventListener('click', () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    document.querySelectorAll('.reader-word').forEach((el) => el.classList.remove('active'));
    $('pauseSpeechBtn').textContent = '❚❚ Pause';
  });

  $('previewVoiceBtn').addEventListener('click', () => {
    speakSegments([{ speaker: 'A', text: 'Hello! This is a quick voice preview in AuraVox AI Studio.' }]);
  });

  $('abCompareBtn').addEventListener('click', () => {
    const vA = $('voiceSelectA').value;
    const vB = $('voiceSelectB').value;
    const sample = (state.pipeline && state.pipeline.norm.spokenText.split(/[.!?]/)[0]) || 'Testing voice comparison in AuraVox Studio.';
    speakSegments([
      { speaker: 'A', text: `Voice A: ${sample}` },
      { speaker: 'B', text: `Voice B: ${sample}` }
    ]);
    showToast(`Comparing ${vA.split(' ')[0]} vs ${vB.split(' ')[0]}`);
  });

  /* ------------------------------------------------------------------------
     Engine B Playback (Studio DSP + Pause/Resume + Click-to-Seek + Loop)
     ------------------------------------------------------------------------ */
  function stopVocoder(resetOffset) {
    if (state.srcNode) {
      try { state.srcNode.onended = null; state.srcNode.stop(); } catch (_) {}
      state.srcNode = null;
    }
    cancelAnimationFrame(state.rafId);
    state.playingB = false;
    if (resetOffset) {
      state.pausedB = false;
      state.playOffsetSec = 0;
      $('nowPhonemeBadge').textContent = 'Now: —';
      $('pauseVocoderBtn').textContent = '❚❚ Pause';
      renderCanvases();
    }
  }

  function startVocoderFrom(offsetSec) {
    if (!state.pcmData) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!state.audioCtx) state.audioCtx = new AC();
    if (state.audioCtx.state === 'suspended') state.audioCtx.resume();

    stopVocoder(false);
    const { pcm, sampleRate } = state.pcmData;
    const buf = state.audioCtx.createBuffer(1, pcm.length, sampleRate);
    buf.copyToChannel(pcm, 0);

    const gain = state.audioCtx.createGain();
    gain.gain.value = Number($('volSlider').value);
    const src = state.audioCtx.createBufferSource();
    src.buffer = buf;
    src.loop = state.loopB;
    src.connect(gain);
    gain.connect(state.audioCtx.destination);

    const safeOffset = Math.max(0, Math.min(buf.duration - 0.02, offsetSec || 0));
    state.playOffsetSec = safeOffset;
    state.playStartCtxTime = state.audioCtx.currentTime - safeOffset;
    state.playingB = true;
    state.pausedB = false;
    $('pauseVocoderBtn').textContent = '❚❚ Pause';

    src.onended = () => {
      if (state.playingB && !state.pausedB && !state.loopB) stopVocoder(true);
    };
    src.start(0, safeOffset);
    state.srcNode = src;

    (function tickPlayhead() {
      if (!state.playingB || !state.audioCtx) return;
      let elapsed = state.audioCtx.currentTime - state.playStartCtxTime;
      if (state.loopB) elapsed = elapsed % buf.duration;
      const ratio = Math.min(1, elapsed / buf.duration);
      const tMs = elapsed * 1000;
      const ph = state.pipeline.prosody.timeline.find((p) => tMs >= p.startMs && tMs <= p.endMs);
      $('nowPhonemeBadge').textContent = ph ? `Now: ${state.notation === 'ipa' ? ph.def.ipa : ph.code} (${ph.word})` : 'Now: —';
      renderCanvases(ratio);
      if (ratio < 1 || state.loopB) state.rafId = requestAnimationFrame(tickPlayhead);
    })();
  }

  $('playVocoderBtn').addEventListener('click', () => {
    startVocoderFrom(0);
    saveHistory('Studio DSP');
  });

  $('pauseVocoderBtn').addEventListener('click', () => {
    if (state.playingB && state.audioCtx) {
      const elapsed = state.audioCtx.currentTime - state.playStartCtxTime;
      stopVocoder(false);
      state.pausedB = true;
      state.playOffsetSec = elapsed;
      $('pauseVocoderBtn').textContent = '▶ Resume';
    } else if (state.pausedB) {
      startVocoderFrom(state.playOffsetSec);
    }
  });

  $('loopVocoderBtn').addEventListener('click', () => {
    state.loopB = !state.loopB;
    $('loopVocoderBtn').setAttribute('aria-pressed', String(state.loopB));
    if (state.srcNode) state.srcNode.loop = state.loopB;
    showToast(`Loop: ${state.loopB ? 'On' : 'Off'}`);
  });

  $('waveCanvas').addEventListener('click', (e) => {
    if (!state.pcmData) return;
    const rect = $('waveCanvas').getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const sec = ratio * (state.pcmData.pcm.length / state.pcmData.sampleRate);
    startVocoderFrom(sec);
  });

  /* ------------------------------------------------------------------------
     Exports: WAV, SRT & JSON
     ------------------------------------------------------------------------ */
  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $('downloadWavBtn').addEventListener('click', () => {
    if (!state.pcmData) return;
    triggerDownload(E.encodeWAV(state.pcmData.pcm, state.pcmData.sampleRate), 'auravox-studio.wav');
    showToast('Downloaded auravox-studio.wav');
  });

  $('downloadSrtBtn').addEventListener('click', () => {
    if (!state.pipeline) return;
    const srt = E.buildSRT(state.pipeline.prosody);
    triggerDownload(new Blob([srt], { type: 'text/plain' }), 'auravox-subtitles.srt');
    showToast('Downloaded auravox-subtitles.srt');
  });

  $('downloadJsonBtn').addEventListener('click', () => {
    if (!state.pipeline) return;
    const payload = {
      generator: 'AuraVox AI by Md Arman',
      emotion: state.emotion,
      timbre: $('timbreSelect').value,
      normalized: state.pipeline.norm.spokenText,
      rulesApplied: state.pipeline.norm.rules,
      phonemes: state.pipeline.prosody.timeline.map((p) => ({ word: p.word, code: p.code, ipa: p.def.ipa, f0Hz: p.f0, durMs: p.durMs }))
    };
    triggerDownload(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), 'auravox-pipeline.json');
    showToast('Downloaded auravox-pipeline.json');
  });

  /* ------------------------------------------------------------------------
     Event Bindings: Presets, Mode, Sliders, Emotions, Colormaps
     ------------------------------------------------------------------------ */
  document.querySelectorAll('#presetChips .chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#presetChips .chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const key = btn.getAttribute('data-preset');
      scriptInput.value = PRESETS[key] || PRESETS.intro;
      if (key === 'dialogue') $('modeDialogueBtn').click();
      else runPipeline();
    });
  });

  $('modeSingleBtn').addEventListener('click', () => {
    state.mode = 'single';
    $('modeSingleBtn').classList.add('active');
    $('modeDialogueBtn').classList.remove('active');
    $('speakerBWrap').classList.add('hidden');
  });

  $('modeDialogueBtn').addEventListener('click', () => {
    state.mode = 'dialogue';
    $('modeDialogueBtn').classList.add('active');
    $('modeSingleBtn').classList.remove('active');
    $('speakerBWrap').classList.remove('hidden');
    if (!scriptInput.value.includes('[Speaker A]:')) {
      scriptInput.value = PRESETS.dialogue;
    }
    runPipeline();
  });

  document.querySelectorAll('#emotionGroup .chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#emotionGroup .chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.emotion = btn.getAttribute('data-emotion');
      runPipeline();
    });
  });

  $('notationArpaBtn').addEventListener('click', () => {
    state.notation = 'arpa';
    $('notationArpaBtn').classList.add('active');
    $('notationIpaBtn').classList.remove('active');
    if (state.pipeline) { renderG2P(state.pipeline.g2p); renderDurationTrack(state.pipeline.prosody); }
  });

  $('notationIpaBtn').addEventListener('click', () => {
    state.notation = 'ipa';
    $('notationIpaBtn').classList.add('active');
    $('notationArpaBtn').classList.remove('active');
    if (state.pipeline) { renderG2P(state.pipeline.g2p); renderDurationTrack(state.pipeline.prosody); }
  });

  document.querySelectorAll('[data-cmap]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-cmap]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.cmap = btn.getAttribute('data-cmap');
      drawSpecCanvas();
    });
  });

  const sliderMap = [
    ['rateSlider', 'rateVal', (v) => `${Number(v).toFixed(1)}×`],
    ['pitchSlider', 'pitchVal', (v) => Number(v).toFixed(1)],
    ['volSlider', 'volVal', (v) => `${Math.round(Number(v) * 100)}%`],
    ['warmthSlider', 'warmthVal', (v) => `${v}%`],
    ['reverbSlider', 'reverbVal', (v) => `${v}%`],
    ['vibratoSlider', 'vibratoVal', (v) => `${v}%`]
  ];
  sliderMap.forEach(([id, outId, fmt]) => {
    $(id).addEventListener('input', () => {
      $(outId).textContent = fmt($(id).value);
      runPipeline();
    });
  });

  $('timbreSelect').addEventListener('change', runPipeline);
  scriptInput.addEventListener('input', runPipeline);
  window.addEventListener('resize', () => renderCanvases());

  renderDictList();
  renderHistory();
  runPipeline();
})();
