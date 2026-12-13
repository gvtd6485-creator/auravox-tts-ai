/* ==========================================================================
   AuraVox AI — Client-Side NLP, G2P, Prosody, DSP Vocoder & Exporters
   ========================================================================== */
(function (global) {
  const SAMPLE_RATE = 22050;

  const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
    'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const ORDINALS = {
    1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', 6: 'sixth', 7: 'seventh', 8: 'eighth',
    9: 'ninth', 10: 'tenth', 11: 'eleventh', 12: 'twelfth', 13: 'thirteenth', 14: 'fourteenth',
    15: 'fifteenth', 16: 'sixteenth', 17: 'seventeenth', 18: 'eighteenth', 19: 'nineteenth',
    20: 'twentieth', 21: 'twenty first', 22: 'twenty second', 23: 'twenty third', 24: 'twenty fourth',
    25: 'twenty fifth', 26: 'twenty sixth', 27: 'twenty seventh', 28: 'twenty eighth', 29: 'twenty ninth',
    30: 'thirtieth', 31: 'thirty first'
  };

  function numToWords(n) {
    n = Math.floor(Math.abs(Number(n)));
    if (n === 0) return 'zero';
    if (n < 20) return ONES[n];
    if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
    if (n < 1000) return ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + numToWords(n % 100) : '');
    if (n < 1000000) return numToWords(Math.floor(n / 1000)) + ' thousand' + (n % 1000 ? ' ' + numToWords(n % 1000) : '');
    return String(n);
  }

  function yearToWords(y) {
    const num = Number(y);
    if (num >= 2000 && num <= 2009) return 'two thousand ' + (num === 2000 ? '' : ONES[num - 2000]).trim();
    if (num >= 1900 && num <= 2099) {
      const hi = Math.floor(num / 100);
      const lo = num % 100;
      return numToWords(hi) + (lo === 0 ? ' hundred' : lo < 10 ? ' oh ' + ONES[lo] : ' ' + numToWords(lo));
    }
    return numToWords(num);
  }

  const ABBREVS = {
    'Dr.': 'Doctor', 'Mr.': 'Mister', 'Mrs.': 'Missus', 'Ms.': 'Miss', 'Prof.': 'Professor',
    'Jan': 'January', 'Feb': 'February', 'Mar': 'March', 'Apr': 'April', 'Aug': 'August',
    'Sep': 'September', 'Sept': 'September', 'Oct': 'October', 'Nov': 'November', 'Dec': 'December',
    'vs.': 'versus', 'etc.': 'et cetera', 'e.g.': 'for example', 'i.e.': 'that is'
  };

  const ACRONYMS = new Set(['AI', 'ML', 'TTS', 'NST', 'API', 'URL', 'HTTP', 'HTTPS', 'JSON', 'WAV', 'SRT', 'DSP', 'F0', 'CPU', 'GPU', 'LPU', 'AM', 'PM']);

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function normalizeText(raw, customDict) {
    const rules = [];
    const custom = customDict || {};

    // Parse multi-speaker segments first
    const lines = raw.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const segments = [];
    lines.forEach((line) => {
      const m = line.match(/^\[(Speaker\s*[AB])\]\s*:\s*(.*)$/i);
      if (m) {
        segments.push({ speaker: m[1].toUpperCase().includes('B') ? 'B' : 'A', raw: m[2] });
      } else {
        segments.push({ speaker: 'A', raw: line });
      }
    });

    function transform(text) {
      let out = text;
      const pushRule = (cat, before, after) => {
        if (before !== after) rules.push({ cat, before, after });
      };

      // Custom user dictionary overrides
      Object.keys(custom).forEach((word) => {
        if (!word) return;
        const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`\\b${escaped}\\b`, 'gi');
        out = out.replace(re, (m) => {
          pushRule('CUSTOM', m, custom[word]);
          return `<<M>>${custom[word]}<</M>>`;
        });
      });

      // Inline pause tags [pause 350ms]
      out = out.replace(/\[pause\s+(\d+)\s*ms\]/gi, (m, ms) => {
        pushRule('PAUSE', m, `${ms}ms break`);
        return ` <<PAUSE:${ms}>> `;
      });

      // URLs & domains
      out = out.replace(/\bhttps?:\/\/[^\s]+|\b[a-z0-9-]+\.(?:com|org|io|dev|app|ai)(?:\/[^\s.,!?]*)?/gi, (m) => {
        const spoken = m.replace(/^https?:\/\//i, '').replace(/\./g, ' dot ').replace(/\//g, ' slash ').replace(/-/g, ' ');
        pushRule('URL', m, spoken.trim());
        return `<<M>>${spoken.trim()}<</M>>`;
      });

      // Currencies ($5.50, ₹1,250)
      out = out.replace(/([$₹])([\d,]+)(?:\.(\d{1,2}))?/g, (m, sym, whole, frac) => {
        const unit = sym === '₹' ? 'rupees' : 'dollars';
        const sub = sym === '₹' ? 'paise' : 'cents';
        const w = numToWords(whole.replace(/,/g, ''));
        let spoken = `${w} ${unit}`;
        if (frac) {
          const fNum = Number(frac.padEnd(2, '0'));
          if (fNum > 0) spoken += ` and ${numToWords(fNum)} ${sub}`;
        }
        pushRule('CURRENCY', m, spoken);
        return `<<M>>${spoken}<</M>>`;
      });

      // Clock time (10:30 AM)
      out = out.replace(/\b(\d{1,2}):(\d{2})\b/g, (m, hh, mm) => {
        const hWord = numToWords(Number(hh));
        const mNum = Number(mm);
        const mWord = mNum === 0 ? "o'clock" : mNum < 10 ? `oh ${numToWords(mNum)}` : numToWords(mNum);
        const spoken = `${hWord} ${mWord}`;
        pushRule('CLOCK TIME', m, spoken);
        return `<<M>>${spoken}<</M>>`;
      });

      // Percentages
      out = out.replace(/\b(\d+(?:\.\d+)?)%/g, (m, val) => {
        const parts = val.split('.');
        const spoken = parts[1]
          ? `${numToWords(parts[0])} point ${parts[1].split('').map((d) => numToWords(d)).join(' ')} percent`
          : `${numToWords(parts[0])} percent`;
        pushRule('PERCENT', m, spoken);
        return `<<M>>${spoken}<</M>>`;
      });

      // Ordinals (29th, 1st)
      out = out.replace(/\b(\d{1,2})(st|nd|rd|th)\b/gi, (m, num) => {
        const spoken = ORDINALS[Number(num)] || (numToWords(num) + 'th');
        pushRule('ORDINAL', m, spoken);
        return `<<M>>${spoken}<</M>>`;
      });

      // Abbreviations
      Object.keys(ABBREVS).forEach((abbr) => {
        const esc = abbr.replace(/\./g, '\\.');
        const re = new RegExp(`\\b${esc}`, 'g');
        out = out.replace(re, (m) => {
          pushRule('ABBREV', m, ABBREVS[abbr]);
          return `<<M>>${ABBREVS[abbr]}<</M>>`;
        });
      });

      // Standalone 4-digit years (1900–2099) & plain numbers
      out = out.replace(/\b(19\d{2}|20\d{2})\b/g, (m) => {
        const spoken = yearToWords(m);
        pushRule('YEAR', m, spoken);
        return `<<M>>${spoken}<</M>>`;
      });
      out = out.replace(/\b\d+(?:,\d{3})*(?:\.\d+)?\b/g, (m) => {
        const clean = m.replace(/,/g, '');
        const [w, d] = clean.split('.');
        const spoken = d ? `${numToWords(w)} point ${d.split('').map((x) => numToWords(x)).join(' ')}` : numToWords(w);
        pushRule('NUMBER', m, spoken);
        return `<<M>>${spoken}<</M>>`;
      });

      // Acronyms
      out = out.replace(/\b[A-Z0-9]{2,5}\b/g, (m) => {
        if (!ACRONYMS.has(m)) return m;
        const spoken = m.split('').join(' ');
        pushRule('ACRONYM', m, spoken);
        return `<<M>>${spoken}<</M>>`;
      });

      // Symbols
      out = out.replace(/&/g, () => {
        pushRule('SYMBOL', '&', 'and');
        return '<<M>>and<</M>>';
      });

      return out;
    }

    const transformedSegs = segments.map((s) => ({ speaker: s.speaker, marked: transform(s.raw) }));
    const combinedMarked = transformedSegs.map((s) => s.marked).join(' ');

    const spokenHtml = escapeHtml(combinedMarked)
      .replace(/&lt;&lt;M&gt;&gt;/g, '<mark>')
      .replace(/&lt;&lt;\/M&gt;&gt;/g, '</mark>')
      .replace(/&lt;&lt;PAUSE:(\d+)&gt;&gt;/g, '<mark>[$1ms pause]</mark>');

    const spokenText = combinedMarked
      .replace(/<<\/?M>>/g, '')
      .replace(/<<PAUSE:\d+>>/g, ' , ')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();

    const cleanSegs = transformedSegs.map((s) => ({
      speaker: s.speaker,
      text: s.marked.replace(/<<\/?M>>/g, '').replace(/<<PAUSE:\d+>>/g, ' , ').replace(/\*([^*]+)\*/g, '$1').replace(/\s+/g, ' ').trim(),
      marked: s.marked
    }));

    return {
      rawHtml: escapeHtml(raw),
      spokenHtml,
      spokenText,
      rules,
      segments: cleanSegs
    };
  }

  /* ========================================================================
     STAGE 02: GRAPHEME -> PHONEME (ARPAbet + IPA + Formant Table)
     ======================================================================== */
  const PHONEMES = {
    AA: { ipa: 'ɑ', cat: 'vowel', f1: 730, f2: 1090, f3: 2440, v: 1, dur: 110 },
    AE: { ipa: 'æ', cat: 'vowel', f1: 660, f2: 1720, f3: 2410, v: 1, dur: 108 },
    AH: { ipa: 'ʌ', cat: 'vowel', f1: 640, f2: 1190, f3: 2390, v: 1, dur: 90 },
    AO: { ipa: 'ɔ', cat: 'vowel', f1: 570, f2: 840, f3: 2410, v: 1, dur: 115 },
    EH: { ipa: 'ɛ', cat: 'vowel', f1: 530, f2: 1840, f3: 2480, v: 1, dur: 95 },
    ER: { ipa: 'ɝ', cat: 'vowel', f1: 490, f2: 1350, f3: 1690, v: 1, dur: 112 },
    IH: { ipa: 'ɪ', cat: 'vowel', f1: 390, f2: 1990, f3: 2550, v: 1, dur: 82 },
    IY: { ipa: 'i', cat: 'vowel', f1: 270, f2: 2290, f3: 3010, v: 1, dur: 108 },
    UH: { ipa: 'ʊ', cat: 'vowel', f1: 440, f2: 1020, f3: 2240, v: 1, dur: 88 },
    UW: { ipa: 'u', cat: 'vowel', f1: 300, f2: 870, f3: 2240, v: 1, dur: 110 },
    AW: { ipa: 'aʊ', cat: 'diphthong', f1: 700, f2: 1150, f3: 2420, v: 1, dur: 130 },
    AY: { ipa: 'aɪ', cat: 'diphthong', f1: 720, f2: 1300, f3: 2450, v: 1, dur: 132 },
    EY: { ipa: 'eɪ', cat: 'diphthong', f1: 480, f2: 1950, f3: 2580, v: 1, dur: 122 },
    OW: { ipa: 'oʊ', cat: 'diphthong', f1: 490, f2: 910, f3: 2350, v: 1, dur: 124 },
    OY: { ipa: 'ɔɪ', cat: 'diphthong', f1: 540, f2: 960, f3: 2380, v: 1, dur: 130 },
    B: { ipa: 'b', cat: 'stop', f1: 220, f2: 800, f3: 2100, v: 1, dur: 60 },
    D: { ipa: 'd', cat: 'stop', f1: 240, f2: 1650, f3: 2500, v: 1, dur: 58 },
    G: { ipa: 'ɡ', cat: 'stop', f1: 240, f2: 1400, f3: 2200, v: 1, dur: 62 },
    K: { ipa: 'k', cat: 'stop', f1: 280, f2: 1400, f3: 2300, v: 0, dur: 68 },
    P: { ipa: 'p', cat: 'stop', f1: 240, f2: 850, f3: 2100, v: 0, dur: 66 },
    T: { ipa: 't', cat: 'stop', f1: 260, f2: 1700, f3: 2550, v: 0, dur: 62 },
    CH: { ipa: 'tʃ', cat: 'affricate', f1: 300, f2: 1850, f3: 2700, v: 0, dur: 86 },
    JH: { ipa: 'dʒ', cat: 'affricate', f1: 280, f2: 1800, f3: 2650, v: 1, dur: 80 },
    DH: { ipa: 'ð', cat: 'fricative', f1: 310, f2: 1500, f3: 2450, v: 1, dur: 64 },
    F: { ipa: 'f', cat: 'fricative', f1: 340, f2: 1100, f3: 2300, v: 0, dur: 82 },
    HH: { ipa: 'h', cat: 'fricative', f1: 480, f2: 1500, f3: 2500, v: 0, dur: 64 },
    S: { ipa: 's', cat: 'fricative', f1: 320, f2: 1650, f3: 2850, v: 0, dur: 94 },
    SH: { ipa: 'ʃ', cat: 'fricative', f1: 310, f2: 1800, f3: 2750, v: 0, dur: 96 },
    TH: { ipa: 'θ', cat: 'fricative', f1: 320, f2: 1450, f3: 2450, v: 0, dur: 80 },
    V: { ipa: 'v', cat: 'fricative', f1: 290, f2: 1150, f3: 2300, v: 1, dur: 70 },
    Z: { ipa: 'z', cat: 'fricative', f1: 290, f2: 1600, f3: 2750, v: 1, dur: 80 },
    ZH: { ipa: 'ʒ', cat: 'fricative', f1: 290, f2: 1750, f3: 2650, v: 1, dur: 82 },
    M: { ipa: 'm', cat: 'nasal', f1: 280, f2: 950, f3: 2200, v: 1, dur: 72 },
    N: { ipa: 'n', cat: 'nasal', f1: 280, f2: 1450, f3: 2450, v: 1, dur: 70 },
    NG: { ipa: 'ŋ', cat: 'nasal', f1: 290, f2: 1300, f3: 2300, v: 1, dur: 78 },
    L: { ipa: 'l', cat: 'liquid', f1: 350, f2: 1050, f3: 2650, v: 1, dur: 70 },
    R: { ipa: 'ɹ', cat: 'liquid', f1: 380, f2: 1200, f3: 1680, v: 1, dur: 74 },
    W: { ipa: 'w', cat: 'liquid', f1: 320, f2: 720, f3: 2200, v: 1, dur: 68 },
    Y: { ipa: 'j', cat: 'liquid', f1: 280, f2: 2150, f3: 2900, v: 1, dur: 66 },
    PAU: { ipa: '⏸', cat: 'pause', f1: 0, f2: 0, f3: 0, v: 0, dur: 180 }
  };

  const LEXICON = {
    hello: ['HH', 'AH', 'L', 'OW'], my: ['M', 'AY'], name: ['N', 'EY', 'M'], is: ['IH', 'Z'],
    arman: ['AA', 'R', 'M', 'AA', 'N'], md: ['EH', 'M', 'D', 'IY'], a: ['EY'], an: ['AE', 'N'],
    the: ['DH', 'AH'], and: ['AE', 'N', 'D'], or: ['AO', 'R'], for: ['F', 'AO', 'R'], to: ['T', 'UW'],
    of: ['AH', 'V'], in: ['IH', 'N'], on: ['AA', 'N'], at: ['AE', 'T'], by: ['B', 'AY'],
    with: ['W', 'IH', 'DH'], from: ['F', 'R', 'AH', 'M'], this: ['DH', 'IH', 'S'], that: ['DH', 'AE', 'T'],
    you: ['Y', 'UW'], your: ['Y', 'AO', 'R'], we: ['W', 'IY'], they: ['DH', 'EY'], it: ['IH', 'T'],
    speech: ['S', 'P', 'IY', 'CH'], voice: ['V', 'OY', 'S'], text: ['T', 'EH', 'K', 'S', 'T'],
    neural: ['N', 'UH', 'R', 'AH', 'L'], audio: ['AO', 'D', 'IY', 'OW'], sound: ['S', 'AW', 'N', 'D'],
    pitch: ['P', 'IH', 'CH'], speed: ['S', 'P', 'IY', 'D'], model: ['M', 'AA', 'D', 'AH', 'L'],
    models: ['M', 'AA', 'D', 'AH', 'L', 'Z'], studio: ['S', 'T', 'UW', 'D', 'IY', 'OW'],
    welcome: ['W', 'EH', 'L', 'K', 'AH', 'M'], project: ['P', 'R', 'AA', 'JH', 'EH', 'K', 'T'],
    studying: ['S', 'T', 'AH', 'D', 'IY', 'IH', 'NG'], pune: ['P', 'UW', 'N', 'EY'],
    doctor: ['D', 'AA', 'K', 'T', 'ER'], paid: ['P', 'EY', 'D'], five: ['F', 'AY', 'V'],
    dollars: ['D', 'AA', 'L', 'ER', 'Z'], fifty: ['F', 'IH', 'F', 'T', 'IY'], cents: ['S', 'EH', 'N', 'T', 'S'],
    rupees: ['R', 'UW', 'P', 'IY', 'Z'], one: ['W', 'AH', 'N'], two: ['T', 'UW'], three: ['TH', 'R', 'IY'],
    four: ['F', 'AO', 'R'], six: ['S', 'IH', 'K', 'S'], seven: ['S', 'EH', 'V', 'AH', 'N'],
    eight: ['EY', 'T'], nine: ['N', 'AY', 'N'], ten: ['T', 'EH', 'N'], twenty: ['T', 'W', 'EH', 'N', 'T', 'IY'],
    thirty: ['TH', 'ER', 'T', 'IY'], hundred: ['HH', 'AH', 'N', 'D', 'R', 'AH', 'D'],
    thousand: ['TH', 'AW', 'Z', 'AH', 'N', 'D'], books: ['B', 'UH', 'K', 'S'],
    november: ['N', 'OW', 'V', 'EH', 'M', 'B', 'ER'], question: ['K', 'W', 'EH', 'S', 'CH', 'AH', 'N'],
    yes: ['Y', 'EH', 'S'], listen: ['L', 'IH', 'S', 'AH', 'N'], quick: ['K', 'W', 'IH', 'K'],
    brown: ['B', 'R', 'AW', 'N'], fox: ['F', 'AA', 'K', 'S'], jumps: ['JH', 'AH', 'M', 'P', 'S'],
    over: ['OW', 'V', 'ER'], lazy: ['L', 'EY', 'Z', 'IY'], dog: ['D', 'AO', 'G'],
    github: ['G', 'IH', 'T', 'HH', 'AH', 'B'], dot: ['D', 'AA', 'T'], com: ['K', 'AA', 'M'],
    slash: ['S', 'L', 'AE', 'SH'], visit: ['V', 'IH', 'Z', 'IH', 'T'], explore: ['IH', 'K', 'S', 'P', 'L', 'AO', 'R'],
    thank: ['TH', 'AE', 'NG', 'K'], listening: ['L', 'IH', 'S', 'AH', 'N', 'IH', 'NG'],
    science: ['S', 'AY', 'AH', 'N', 'S'], python: ['P', 'AY', 'TH', 'AA', 'N'],
    learning: ['L', 'ER', 'N', 'IH', 'NG'], system: ['S', 'IH', 'S', 'T', 'AH', 'M']
  };

  function ltsFallback(word) {
    const w = word.toLowerCase().replace(/[^a-z]/g, '');
    if (!w) return [];
    const out = [];
    let i = 0;
    const pairs = {
      th: 'TH', sh: 'SH', ch: 'CH', ph: 'F', ng: 'NG', qu: 'K', ee: 'IY', ea: 'IY',
      oo: 'UW', ou: 'AW', ow: 'OW', ai: 'EY', ay: 'EY', oa: 'OW', er: 'ER', ar: 'AA', or: 'AO'
    };
    const singles = {
      a: 'AE', b: 'B', c: 'K', d: 'D', e: 'EH', f: 'F', g: 'G', h: 'HH', i: 'IH', j: 'JH',
      k: 'K', l: 'L', m: 'M', n: 'N', o: 'AA', p: 'P', q: 'K', r: 'R', s: 'S', t: 'T',
      u: 'AH', v: 'V', w: 'W', x: 'K', y: 'Y', z: 'Z'
    };
    while (i < w.length) {
      const two = w.slice(i, i + 2);
      if (pairs[two]) {
        out.push(pairs[two]);
        if (two === 'qu') out.push('W');
        if (two === 'ar') out.push('R');
        if (two === 'or') out.push('R');
        i += 2;
      } else {
        const ch = w[i];
        if (ch === 'e' && i === w.length - 1 && out.length > 1) {
          i++;
          continue;
        }
        if (singles[ch]) out.push(singles[ch]);
        i++;
      }
    }
    return out.length ? out : ['AH'];
  }

  function graphemeToPhoneme(markedText, customDict) {
    const clean = markedText.replace(/<<\/?M>>/g, '');
    const tokens = clean.match(/<<PAUSE:\d+>>|\*[^*]+\*|[A-Za-z']+|[.,!?;:]/g) || [];
    const wordCards = [];
    const flatPhonemes = [];

    tokens.forEach((tok) => {
      const pauseM = tok.match(/^<<PAUSE:(\d+)>>$/);
      if (pauseM) {
        const ms = Math.min(2000, Math.max(80, Number(pauseM[1])));
        wordCards.push({ word: `${ms}ms`, source: 'pause', phonemes: ['PAU'], durMs: ms });
        flatPhonemes.push({ code: 'PAU', word: '[pause]', emph: false, durMs: ms, endPunct: ',' });
        return;
      }
      if (/^[.,!?;:]$/.test(tok)) {
        const ms = tok === ',' ? 150 : 280;
        wordCards.push({ word: tok, source: 'punct', phonemes: ['PAU'], durMs: ms });
        flatPhonemes.push({ code: 'PAU', word: tok, emph: false, durMs: ms, endPunct: tok });
        return;
      }
      const emph = tok.startsWith('*') && tok.endsWith('*');
      const bare = tok.replace(/^\*|\*$/g, '');
      const low = bare.toLowerCase();
      let source = 'lts';
      let phs;
      if (customDict && customDict[low]) {
        source = 'custom';
        phs = LEXICON[low] || ltsFallback(low);
      } else if (LEXICON[low]) {
        source = 'lexicon';
        phs = LEXICON[low];
      } else {
        phs = ltsFallback(low);
      }
      wordCards.push({ word: bare, source, phonemes: phs, emph });
      phs.forEach((code, idx) => {
        flatPhonemes.push({ code, word: bare, emph: emph && idx === 0, endPunct: '' });
      });
    });

    return { wordCards, flatPhonemes };
  }

  /* ========================================================================
     STAGE 03: PROSODY PLANNER (Emotions, Timbres, F0 Contour & Durations)
     ======================================================================== */
  const TIMBRES = {
    'warm-baritone': { baseF0: 112, fScale: 0.94, breath: 0.05 },
    'studio-alto': { baseF0: 168, fScale: 1.0, breath: 0.06 },
    'bright-soprano': { baseF0: 224, fScale: 1.08, breath: 0.05 },
    'cyber-vocoder': { baseF0: 135, fScale: 1.03, breath: 0.02 },
    'airy-whisper': { baseF0: 158, fScale: 1.0, breath: 0.55 }
  };

  const EMOTIONS = {
    neutral: { f0Mul: 1.0, range: 26, rateMul: 1.0 },
    cheerful: { f0Mul: 1.12, range: 44, rateMul: 1.08 },
    calm: { f0Mul: 0.92, range: 16, rateMul: 0.88 },
    dramatic: { f0Mul: 1.04, range: 56, rateMul: 0.92 },
    newscast: { f0Mul: 1.02, range: 30, rateMul: 1.06 },
    whisper: { f0Mul: 0.96, range: 10, rateMul: 0.92, whisper: true }
  };

  function planProsody(flatPhonemes, opts) {
    const timbre = TIMBRES[opts.timbre] || TIMBRES['studio-alto'];
    const emo = EMOTIONS[opts.emotion] || EMOTIONS.neutral;
    const rate = Math.max(0.5, Math.min(2.0, (opts.rate || 1.0) * emo.rateMul));
    const pitchMul = Math.max(0.5, Math.min(2.0, opts.pitch || 1.0));
    const base = timbre.baseF0 * emo.f0Mul * pitchMul;
    const n = Math.max(1, flatPhonemes.length);
    const hasQuestion = (opts.rawText || '').trim().endsWith('?');

    let tCursor = 0;
    const timeline = flatPhonemes.map((item, idx) => {
      const def = PHONEMES[item.code] || PHONEMES.AH;
      const baseDur = item.durMs || def.dur;
      const durMs = Math.round((baseDur / rate) * (item.emph ? 1.18 : 1.0));
      const pos = idx / n;
      // Natural declination + phrase wave + question end rise
      let f0 = base * (1.06 - 0.14 * pos) + Math.sin(pos * Math.PI * 5) * (emo.range * 0.45);
      if (item.emph) f0 += emo.range * 0.55;
      if (hasQuestion && pos > 0.78) f0 += (pos - 0.78) * 180;
      if (def.v === 0 && item.code !== 'PAU') f0 = base;

      const entry = {
        ...item,
        def,
        durMs,
        startMs: tCursor,
        endMs: tCursor + durMs,
        f0: Math.round(f0),
        fScale: timbre.fScale,
        breath: emo.whisper ? 0.7 : timbre.breath
      };
      tCursor += durMs;
      return entry;
    });

    return { timeline, totalMs: tCursor, baseF0: Math.round(base) };
  }

  /* ========================================================================
     STAGE 04 & 05: FORMANT & HARMONIC VOCODER + MEL-SPECTROGRAM + FX
     ======================================================================== */
  function synthesizePCM(prosody, fx) {
    const totalSamples = Math.max(2205, Math.ceil((prosody.totalMs / 1000) * SAMPLE_RATE));
    const pcm = new Float32Array(totalSamples);
    const warmth = (fx.warmth ?? 35) / 100;
    const reverbAmt = (fx.reverb ?? 22) / 100;
    const vibratoAmt = (fx.vibrato ?? 18) / 100;

    let phase = 0;
    // State for 3 simple 2nd-order resonant filters
    let z1a = 0, z1b = 0, z2a = 0, z2b = 0, z3a = 0, z3b = 0;

    function biquadCoeffs(freq, bw) {
      const r = Math.exp(-Math.PI * bw / SAMPLE_RATE);
      const c = 2 * Math.cos(2 * Math.PI * freq / SAMPLE_RATE);
      return { a1: -r * c, a2: r * r, g: (1 - r) * 0.65 };
    }

    const frameHop = Math.round(SAMPLE_RATE * 0.01); // 10ms frames
    const numFrames = Math.max(1, Math.ceil(totalSamples / frameHop));
    const melSpec = new Array(numFrames);

    let pIdx = 0;
    for (let s = 0; s < totalSamples; s++) {
      const tMs = (s / SAMPLE_RATE) * 1000;
      while (pIdx < prosody.timeline.length - 1 && tMs > prosody.timeline[pIdx].endMs) pIdx++;
      const seg = prosody.timeline[pIdx] || prosody.timeline[0];

      if (!seg || seg.code === 'PAU') {
        pcm[s] = 0;
        continue;
      }

      const localPos = Math.min(1, Math.max(0, (tMs - seg.startMs) / Math.max(1, seg.durMs)));
      const env = Math.sin(Math.min(1, localPos * 4) * (Math.PI / 2)) *
                  Math.sin(Math.min(1, (1 - localPos) * 4) * (Math.PI / 2));

      const vib = 1 + Math.sin(2 * Math.PI * 5.4 * (s / SAMPLE_RATE)) * (0.015 * vibratoAmt);
      const f0 = Math.max(65, seg.f0 * vib);
      phase += f0 / SAMPLE_RATE;
      if (phase >= 1) phase -= 1;

      // Smooth Rosenberg-like glottal waveform + breath/frication noise
      const glottal = seg.def.v
        ? (phase < 0.6 ? Math.sin((phase / 0.6) * Math.PI) : -0.18 * Math.sin(((phase - 0.6) / 0.4) * Math.PI))
        : 0;
      const noise = (Math.random() * 2 - 1);
      const exc = seg.def.v
        ? (glottal * (1 - seg.breath * 0.55) + noise * (0.06 + seg.breath * 0.42))
        : (noise * 0.38);

      const f1 = Math.max(180, seg.def.f1 * seg.fScale);
      const f2 = Math.max(550, seg.def.f2 * seg.fScale);
      const f3 = Math.max(1400, seg.def.f3 * seg.fScale);

      const c1 = biquadCoeffs(f1, 75 + warmth * 25);
      const y1 = c1.g * exc - c1.a1 * z1a - c1.a2 * z1b;
      z1b = z1a; z1a = y1;

      const c2 = biquadCoeffs(f2, 110);
      const y2 = c2.g * exc - c2.a1 * z2a - c2.a2 * z2b;
      z2b = z2a; z2a = y2;

      const c3 = biquadCoeffs(f3, 150);
      const y3 = c3.g * exc - c3.a1 * z3a - c3.a2 * z3b;
      z3b = z3a; z3a = y3;

      let out = (y1 * 0.95 + y2 * 0.58 + y3 * 0.25) * env;
      // Soft warmth saturation
      if (warmth > 0) out = Math.tanh(out * (1 + warmth * 1.4));
      pcm[s] = out;
    }

    // Room Reverb Multi-Tap Delay
    if (reverbAmt > 0.02) {
      const taps = [Math.round(SAMPLE_RATE * 0.031), Math.round(SAMPLE_RATE * 0.053), Math.round(SAMPLE_RATE * 0.089)];
      const copy = new Float32Array(pcm);
      for (let i = 0; i < totalSamples; i++) {
        let wet = 0;
        taps.forEach((d, ti) => {
          if (i >= d) wet += copy[i - d] * (0.34 / (ti + 1));
        });
        pcm[i] = copy[i] + wet * reverbAmt;
      }
    }

    // Peak Normalize
    let peak = 0.001;
    for (let i = 0; i < totalSamples; i++) peak = Math.max(peak, Math.abs(pcm[i]));
    const normGain = Math.min(2.4, 0.86 / peak);
    for (let i = 0; i < totalSamples; i++) pcm[i] *= normGain;

    // Build 80-band Mel-Spectrogram aligned with formant trajectories
    let fCursor = 0;
    for (let f = 0; f < numFrames; f++) {
      const tMs = f * 10;
      while (fCursor < prosody.timeline.length - 1 && tMs > prosody.timeline[fCursor].endMs) fCursor++;
      const seg = prosody.timeline[fCursor] || prosody.timeline[0];
      const bands = new Float32Array(80);
      if (seg && seg.code !== 'PAU') {
        const f1Hz = seg.def.f1 * seg.fScale;
        const f2Hz = seg.def.f2 * seg.fScale;
        const f3Hz = seg.def.f3 * seg.fScale;
        for (let b = 0; b < 80; b++) {
          const hz = 80 * Math.pow(8000 / 80, b / 79);
          const g1 = Math.exp(-Math.pow((hz - f1Hz) / 210, 2));
          const g2 = Math.exp(-Math.pow((hz - f2Hz) / 340, 2)) * 0.78;
          const g3 = Math.exp(-Math.pow((hz - f3Hz) / 520, 2)) * 0.45;
          const fric = seg.def.v === 0 ? Math.exp(-Math.pow((hz - 3800) / 1800, 2)) * 0.68 : 0;
          const harm = seg.def.v ? (0.12 * Math.abs(Math.sin((hz / Math.max(70, seg.f0)) * Math.PI))) : 0;
          bands[b] = Math.min(1, Math.max(0.02, g1 + g2 + g3 + fric + harm));
        }
      }
      melSpec[f] = bands;
    }

    return { pcm, sampleRate: SAMPLE_RATE, melSpec, frameHop };
  }

  function encodeWAV(pcm, sampleRate) {
    const buffer = new ArrayBuffer(44 + pcm.length * 2);
    const view = new DataView(buffer);
    const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + pcm.length * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, pcm.length * 2, true);
    let offset = 44;
    for (let i = 0; i < pcm.length; i++) {
      const s = Math.max(-1, Math.min(1, pcm[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
      offset += 2;
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }

  function buildSRT(prosody) {
    const fmt = (ms) => {
      const h = Math.floor(ms / 3600000);
      const m = Math.floor((ms % 3600000) / 60000);
      const s = Math.floor((ms % 60000) / 1000);
      const rem = Math.floor(ms % 1000);
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(rem).padStart(3, '0')}`;
    };
    const words = [];
    let cur = null;
    prosody.timeline.forEach((p) => {
      if (p.code === 'PAU') return;
      if (!cur || cur.word !== p.word) {
        cur = { word: p.word, start: p.startMs, end: p.endMs };
        words.push(cur);
      } else {
        cur.end = p.endMs;
      }
    });
    const cues = [];
    for (let i = 0; i < words.length; i += 6) {
      const chunk = words.slice(i, i + 6);
      cues.push(`${cues.length + 1}\n${fmt(chunk[0].start)} --> ${fmt(chunk[chunk.length - 1].end)}\n${chunk.map((w) => w.word).join(' ')}\n`);
    }
    return cues.join('\n');
  }

  global.AuraVoxEngine = {
    SAMPLE_RATE,
    PHONEMES,
    normalizeText,
    graphemeToPhoneme,
    planProsody,
    synthesizePCM,
    encodeWAV,
    buildSRT
  };
})(window);
