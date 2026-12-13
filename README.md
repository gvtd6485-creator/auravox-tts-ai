# AuraVox AI — Neural TTS & Acoustic Glass-Box Studio

Built by **Md Arman** (B.Tech CSE AI/ML @ Newton School of Technology, Pune — URN: `e26b07f0776`).

## Features
- **Dual Synthesis Engines:**
  - **Engine A (Searchable Browser Neural Voices):** Search and filter 200+ OS/browser voices by region, language (`en`, `hi-IN`, `en-IN`), and neural status, with one-click Voice Preview, A/B Comparison, Multi-Speaker Dialogue mode (`[Speaker A]:` / `[Speaker B]:`), and live word-synced reader highlighting.
  - **Engine B (AuraVox Studio Formant & Harmonic DSP Vocoder):** 100% client-side `22,050 Hz` PCM synthesizer featuring 5 vocal timbres, 6 emotion/delivery curves, 3-band warmth saturation, room reverb, vibrato, click-to-seek waveform scrubbing, pause/resume, and loop.
- **5-Stage Glass-Box TTS Pipeline:**
  1. **Text Normalization:** Expands currencies (`$`, `₹`), dates/years, clock times, percentages, URLs, ordinals, abbreviations, acronyms, `[pause Xms]`, and custom pronunciation lexicon overrides.
  2. **Grapheme → Phoneme (G2P):** Embedded lexicon + letter-to-sound rules with live **ARPAbet ↔ IPA** toggle.
  3. **Prosody Planner:** Interactive F0 pitch contour and phoneme duration timeline.
  4. **80-Band Mel-Spectrogram:** Hoverable `Hz` / `dB` / `Time` / `Phoneme` inspection with `Aurora`, `Magma`, and `Cyber` colormaps.
  5. **Vocoder Waveform & Multi-Format Export:** Download **16-bit WAV**, **SRT subtitles**, and **JSON pipeline data**.
- **Session History & Custom Lexicon:** Persistent `localStorage` generation history drawer and custom pronunciation rules modal.

## Run Locally
Static zero-build project — open `index.html` via any local server:
```bash
python3 -m http.server 8080
```
