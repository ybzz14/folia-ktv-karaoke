// ktv-karaoke/scoring.mjs
// Pure DSP and scoring helpers. No DOM, no Folia imports: everything here can be
// tested in Node and reused by client.mjs.

export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

export const round1 = (value) => Math.round(value * 10) / 10;

export function hzToMidi(hz) {
    return 69 + 12 * Math.log2(hz / 440);
}

export function midiToHz(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Scientific pitch notation, e.g. 69 -> "A4". */
export function noteNameFromMidi(midi) {
    if (!isFiniteNumber(midi)) return '--';
    const rounded = Math.round(midi);
    return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
}

/**
 * Estimate the strongest musical pitch in Folia's live playback spectrum.
 *
 * Folia exposes a byte frequency spectrum (normally 512 bins over 0..Nyquist),
 * not the playback samples or a separated vocal stem. This harmonic-comb
 * estimator is therefore a best-effort reference melody estimate from the mix:
 * it scores candidate fundamentals by the presence of their first harmonics.
 * The returned confidence is deliberately conservative and is used to decide
 * how much (if at all) the reference should influence scoring.
 */
export function estimatePitchFromSpectrum(spectrum, sampleRate = 48000, options = {}) {
    const length = spectrum?.length ?? 0;
    if (length < 16) return { midi: null, hz: null, confidence: 0, score: -Infinity, coverage: 0 };
    let peak = 0;
    for (let i = 0; i < length; i += 1) {
        const value = Math.abs(Number(spectrum[i]) || 0);
        if (value > peak) peak = value;
    }
    if (peak < 8) return { midi: null, hz: null, confidence: 0, score: -Infinity, coverage: 0 };
    const scale = peak > 1.5 ? 1 / 255 : 1;
    const magnitudes = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
        magnitudes[i] = clamp(Math.abs(Number(spectrum[i]) || 0) * scale, 0, 1);
    }
    const rate = isFiniteNumber(sampleRate) && sampleRate >= 8000 ? sampleRate : 48000;
    const nyquist = rate / 2;
    const binHz = nyquist / length;
    const minMidi = clamp(options.minMidi ?? 48, 24, 96);
    const maxMidi = clamp(options.maxMidi ?? 84, minMidi + 1, 108);
    const maxHarmonicHz = options.maxHarmonicHz ?? 3800;
    const maxHarmonics = options.maxHarmonics ?? 7;
    const magnitudeAt = (bin) => {
        if (!(bin > 0) || bin >= length - 1) return 0;
        const index = Math.floor(bin);
        const fraction = bin - index;
        return magnitudes[index] * (1 - fraction) + magnitudes[index + 1] * fraction;
    };
    const scoreAt = (midi) => {
        const f0 = midiToHz(midi);
        const harmonics = Math.min(maxHarmonics, Math.floor(Math.min(maxHarmonicHz, nyquist - 100) / f0));
        let sum = 0;
        let weightSum = 0;
        let hit = 0;
        for (let harmonic = 1; harmonic <= harmonics; harmonic += 1) {
            const bin = (f0 * harmonic) / binHz;
            if (bin < 1.2 || bin > length - 2) break;
            const value = magnitudeAt(bin);
            const weight = 1 / Math.pow(harmonic, 0.25);
            sum += weight * Math.log(0.08 + value * 1.7);
            if (value >= 0.07) hit += weight;
            weightSum += weight;
        }
        return weightSum > 0
            ? { log: sum / weightSum, coverage: hit / weightSum }
            : { log: -10, coverage: 0 };
    };
    let best = { midi: null, log: -Infinity };
    for (let midi = minMidi; midi <= maxMidi + 1e-9; midi += 0.25) {
        const score = scoreAt(midi).log;
        if (score > best.log) best = { midi, log: score };
    }
    if (best.midi === null) return { midi: null, hz: null, confidence: 0, score: -Infinity, coverage: 0 };
    let refined = { ...best };
    const refineFrom = Math.max(minMidi, best.midi - 0.3);
    const refineTo = Math.min(maxMidi, best.midi + 0.3);
    for (let midi = refineFrom; midi <= refineTo + 1e-9; midi += 0.025) {
        const score = scoreAt(midi).log;
        if (score > refined.log) refined = { midi, log: score };
    }
    let runnerUp = -Infinity;
    for (let midi = minMidi; midi <= maxMidi + 1e-9; midi += 0.25) {
        if (Math.abs(midi - refined.midi) < 2) continue;
        const score = scoreAt(midi).log;
        if (score > runnerUp) runnerUp = score;
    }
    const parts = scoreAt(refined.midi);
    const contrast = clamp((refined.log - runnerUp) / 0.45, 0, 1);
    const lowBin = Math.max(1, Math.floor(90 / binHz));
    const highBin = Math.min(length - 1, Math.ceil(maxHarmonicHz / binHz));
    let strongest = 0;
    for (let i = lowBin; i <= highBin; i += 1) strongest = Math.max(strongest, magnitudes[i]);
    const confidence = clamp(0.08 + 0.55 * contrast + 0.28 * parts.coverage + 0.22 * strongest, 0, 1);
    return {
        midi: refined.midi,
        hz: midiToHz(refined.midi),
        confidence,
        score: refined.log,
        coverage: parts.coverage,
    };
}

/**
 * Short-window stabilizer for live reference-pitch estimates. It rejects a
 * one-frame jump (usually an octave error), takes the median of recent frames,
 * and lets the reference expire when playback pauses or no estimate arrives.
 */
export class ReferencePitchTracker {
    constructor(options = {}) {
        this.minConfidence = options.minConfidence ?? 0.28;
        this.jumpSemitones = options.jumpSemitones ?? 7;
        this.window = options.window ?? 5;
        this.maxAge = options.maxAge ?? 0.45;
        this.samples = [];
        this.current = null;
        this.confidence = 0;
        this.lastAt = null;
        this.pending = null;
        this.lastEstimate = null;
    }

    reset() {
        this.samples = [];
        this.current = null;
        this.confidence = 0;
        this.lastAt = null;
        this.pending = null;
        this.lastEstimate = null;
    }

    push(estimate, time) {
        const midi = estimate?.midi;
        const confidence = clamp(Number(estimate?.confidence) || 0, 0, 1);
        this.lastEstimate = { ...estimate, midi: isFiniteNumber(midi) ? midi : null, confidence };
        if (!isFiniteNumber(midi) || !isFiniteNumber(time) || confidence < this.minConfidence) {
            return this.snapshot(time);
        }
        if (this.lastAt !== null && time - this.lastAt > 1.5) {
            this.samples = [];
            this.current = null;
            this.pending = null;
        }
        if (this.current !== null && Math.abs(midi - this.current) > this.jumpSemitones) {
            if (!this.pending || time - this.pending.at > 0.6 || Math.abs(midi - this.pending.midi) > 1.5) {
                this.pending = { midi, at: time, hits: 1 };
            } else {
                this.pending.hits += 1;
            }
            if (this.pending.hits < 2) return this.snapshot(time);
            this.samples = [];
            this.pending = null;
        } else {
            this.pending = null;
        }
        this.samples.push({ midi, confidence, at: time });
        if (this.samples.length > this.window) this.samples.splice(0, this.samples.length - this.window);
        const recent = this.samples.slice(-3);
        this.current = median(recent.map((sample) => sample.midi));
        this.confidence = clamp(recent.reduce((sum, sample) => sum + sample.confidence, 0) / recent.length, 0, 1);
        this.lastAt = time;
        return this.snapshot(time);
    }

    snapshot(time = this.lastAt) {
        const valid = this.current !== null && this.lastAt !== null && isFiniteNumber(time) && time - this.lastAt <= this.maxAge;
        return {
            midi: valid ? this.current : null,
            hz: valid ? midiToHz(this.current) : null,
            confidence: valid ? this.confidence : 0,
            rawMidi: this.lastEstimate?.midi ?? null,
            rawConfidence: this.lastEstimate?.confidence ?? 0,
            at: this.lastAt,
        };
    }
}

/** Round a score to one decimal and attach a KTV-style grade. */
export function gradeFor(score) {
    if (!isFiniteNumber(score)) return '--';
    if (score >= 95) return 'SSS';
    if (score >= 90) return 'SS';
    if (score >= 84) return 'S';
    if (score >= 76) return 'A';
    if (score >= 66) return 'B';
    if (score >= 55) return 'C';
    return 'D';
}

/**
 * Normalize the host's lyric lines into guaranteed, ordered scoring windows.
 * Lines without a usable start time cannot be timed and are ignored.
 */
export function normalizeLyricLines(rawLines, duration = Number.POSITIVE_INFINITY) {
    const finiteDuration = isFiniteNumber(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY;
    const lines = [];
    if (!Array.isArray(rawLines)) return lines;
    for (let i = 0; i < rawLines.length; i += 1) {
        const raw = rawLines[i];
        if (!raw || !isFiniteNumber(raw.startTime) || raw.startTime < 0) continue;
        const text = String(raw.fullText ?? raw.text ?? '').trim();
        if (!text) continue;
        lines.push({
            sourceIndex: i,
            text,
            start: raw.startTime,
            authoredEnd: isFiniteNumber(raw.endTime) && raw.endTime > raw.startTime ? raw.endTime : null,
        });
    }
    lines.sort((a, b) => a.start - b.start || a.sourceIndex - b.sourceIndex);
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const nextStart = i + 1 < lines.length ? lines[i + 1].start : null;
        let end;
        if (line.authoredEnd !== null) {
            end = line.authoredEnd;
        } else {
            end = line.start + 4.5;
            if (nextStart !== null) end = Math.min(end, nextStart);
            else if (Number.isFinite(finiteDuration) && finiteDuration > line.start) end = Math.min(end, finiteDuration);
        }
        if (nextStart !== null) end = Math.min(end, Math.max(line.start + 0.15, nextStart));
        if (Number.isFinite(finiteDuration)) end = Math.min(end, finiteDuration);
        line.end = Math.max(line.start + 0.15, end);
    }
    return lines;
}

/** Index of the line active at `time`, or -1 when no line covers that moment. */
export function findLineIndex(lines, time) {
    let found = -1;
    for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].start <= time && time < lines[i].end) found = i;
    }
    return found;
}

function median(values) {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * YIN-style monophonic pitch detector.
 *
 * The analyser frame is decimated to about 24 kHz, then a cumulative mean
 * normalized difference function is evaluated over one 1024-sample window.
 * That is accurate enough for a singing range of 70-1100 Hz and light enough
 * to run on the renderer thread at 20 Hz without an AudioWorklet.
 */
export class PitchDetector {
    constructor(sampleRate = 48000, options = {}) {
        this.sampleRate = sampleRate > 0 ? sampleRate : 48000;
        this.targetRate = options.targetRate ?? 24000;
        this.decimation = Math.max(1, Math.round(this.sampleRate / this.targetRate));
        this.procRate = this.sampleRate / this.decimation;
        this.minHz = options.minHz ?? 70;
        this.maxHz = options.maxHz ?? 1100;
        this.window = options.window ?? 1024;
        this.threshold = options.threshold ?? 0.16;
        this.minClarity = options.minClarity ?? 0.5;
        this.minRms = options.minRms ?? 0.0035;
        this._sampleBuffer = new Float32Array(0);
        this._diff = new Float32Array(0);
        this._cmnd = new Float32Array(0);
    }

    analyze(samples) {
        const inputLength = samples?.length ?? 0;
        let energy = 0;
        for (let i = 0; i < inputLength; i += 1) {
            const value = samples[i];
            if (Number.isFinite(value)) energy += value * value;
        }
        const rms = inputLength > 0 ? Math.sqrt(energy / inputLength) : 0;
        const empty = { hz: null, midi: null, clarity: 0, rms };
        if (inputLength === 0 || rms < this.minRms) return empty;

        const decimation = this.decimation;
        const length = Math.floor(inputLength / decimation);
        if (length < this.window + 32) return empty;
        if (this._sampleBuffer.length < length) this._sampleBuffer = new Float32Array(length);
        const x = this._sampleBuffer;

        let mean = 0;
        for (let i = 0; i < length; i += 1) {
            let sum = 0;
            const base = i * decimation;
            for (let k = 0; k < decimation; k += 1) sum += samples[base + k];
            const value = sum / decimation;
            x[i] = value;
            mean += value;
        }
        mean /= length;
        for (let i = 0; i < length; i += 1) x[i] -= mean;

        const minLag = Math.max(2, Math.floor(this.procRate / this.maxHz));
        const maxLag = Math.min(length - 128, Math.ceil(this.procRate / this.minHz));
        const windowSize = Math.min(this.window, length - maxLag);
        if (maxLag <= minLag + 2 || windowSize < 128) return empty;

        if (this._diff.length < maxLag + 1) this._diff = new Float32Array(maxLag + 1);
        if (this._cmnd.length < maxLag + 1) this._cmnd = new Float32Array(maxLag + 1);
        const diff = this._diff;
        const cmnd = this._cmnd;
        diff[0] = 0;

        for (let lag = 1; lag <= maxLag; lag += 1) {
            let sum = 0;
            for (let i = 0; i < windowSize; i += 1) {
                const delta = x[i] - x[i + lag];
                sum += delta * delta;
            }
            diff[lag] = sum;
        }

        let running = 0;
        cmnd[0] = 1;
        for (let lag = 1; lag <= maxLag; lag += 1) {
            running += diff[lag];
            cmnd[lag] = running > 0 ? (diff[lag] * lag) / running : 1;
        }

        let bestLag = -1;
        for (let lag = minLag; lag <= maxLag; lag += 1) {
            if (cmnd[lag] < this.threshold) {
                while (lag + 1 <= maxLag && cmnd[lag + 1] < cmnd[lag]) lag += 1;
                bestLag = lag;
                break;
            }
        }
        if (bestLag < 0) {
            let minValue = Number.POSITIVE_INFINITY;
            for (let lag = minLag; lag <= maxLag; lag += 1) {
                if (cmnd[lag] < minValue) {
                    minValue = cmnd[lag];
                    bestLag = lag;
                }
            }
        }
        if (bestLag < 0) return empty;

        const clarity = clamp(1 - cmnd[bestLag], 0, 1);
        if (clarity < this.minClarity) return { ...empty, clarity };

        let refinedLag = bestLag;
        if (bestLag > 1 && bestLag < maxLag) {
            const left = cmnd[bestLag - 1];
            const centre = cmnd[bestLag];
            const right = cmnd[bestLag + 1];
            const denominator = left - 2 * centre + right;
            if (Math.abs(denominator) > 1e-12) {
                refinedLag += clamp(0.5 * (left - right) / denominator, -0.5, 0.5);
            }
        }
        const hz = this.procRate / refinedLag;
        if (!Number.isFinite(hz) || hz < this.minHz || hz > this.maxHz) return { ...empty, clarity };
        return { hz, midi: hzToMidi(hz), clarity, rms };
    }
}

const freshStats = () => ({
    inLineTime: 0,
    voicedTime: 0,
    stabilitySum: 0,
    levelSum: 0,
    goodTime: 0,
    onsetTotal: 0,
    onsetHit: 0,
    combo: 0,
    maxCombo: 0,
    comboEvents: 0,
    goodStreak: 0,
    silenceTime: 0,
    poorTime: 0,
    lastCents: null,
    lastPitchHz: null,
    lastLevel: 0,
    referenceTime: 0,
    referenceMatchSum: 0,
    referenceConfidenceSum: 0,
    referenceFrames: 0,
});

function scoreStats(stats) {
    const stability = stats.voicedTime > 0 ? clamp(stats.stabilitySum / stats.voicedTime, 0, 1) : 0;
    const control = stats.voicedTime > 0 ? clamp(stats.levelSum / stats.voicedTime, 0, 1) : 0;
    const coverage = stats.inLineTime > 0 ? clamp(stats.voicedTime / stats.inLineTime, 0, 1) : 0;
    const onsetRate = stats.onsetTotal > 0 ? clamp(stats.onsetHit / stats.onsetTotal, 0, 1) : coverage;
    const rhythm = clamp(0.82 * coverage + 0.18 * onsetRate, 0, 1);
    const referenceCoverage = stats.voicedTime > 0 ? clamp(stats.referenceTime / stats.voicedTime, 0, 1) : 0;
    const referenceConfidence = stats.referenceTime > 0 ? clamp(stats.referenceConfidenceSum / stats.referenceTime, 0, 1) : 0;
    const referenceMatch = stats.referenceTime > 0 ? clamp(stats.referenceMatchSum / stats.referenceTime, 0, 1) : 0;
    const referenceReliability = clamp(referenceCoverage * referenceConfidence, 0, 1);
    // With a reliable original-pitch guide, half of the pitch component compares
    // the singer to the reference (octave-folded); without one, it stays exactly
    // the original stability-only score.
    const referenceWeight = 0.5 * referenceReliability;
    const pitch = clamp(stability * (1 - referenceWeight) + referenceMatch * referenceWeight, 0, 1);
    const raw = clamp(0.45 * pitch * 100 + 0.35 * rhythm * 100 + 0.2 * control * 100, 0, 100);
    const breakdown = {
        pitch: round1(pitch * 100),
        rhythm: round1(rhythm * 100),
        breath: round1(control * 100),
        coverage: round1(coverage * 100),
    };
    if (stats.referenceTime > 0) {
        breakdown.reference = round1(referenceMatch * 100);
        breakdown.referenceCoverage = round1(referenceCoverage * 100);
        breakdown.referenceConfidence = round1(referenceConfidence * 100);
    }
    return {
        raw,
        stability,
        control,
        coverage,
        onsetRate,
        rhythm,
        pitch,
        referenceCoverage,
        referenceConfidence,
        referenceMatch,
        referenceReliability,
        breakdown,
    };
}

/**
 * Time-aware singing scorer.
 *
 * There is no melody/note road supplied by Folia, so this deliberately scores
 * what can be measured from the microphone against the lyric timeline:
 *   pitch stability relative to the singer's recent sustained pitch,
 *   lyric-window coverage + phrase-entry response,
 *   breath/level control inside the natural dynamic range.
 * It does not claim to compare every note against a reference melody.
 */
export class KaraokeScoreEngine {
    constructor(options = {}) {
        this.gate = options.gate ?? 0.0065;
        this.pitchWindow = options.pitchWindow ?? 18;
        this.finalizeGrace = options.finalizeGrace ?? 1.2;
        this.sampleInterval = options.sampleInterval ?? 0.05;
        this.sensitivity = clamp(options.sensitivity ?? 1, 0.4, 3);
        this.songKey = '';
        this.lines = [];
        this.duration = Number.POSITIVE_INFINITY;
        this.songSignature = '';
        this.lastUpdateTime = null;
        this.playing = false;
        this.lastPushTime = null;
        this.finalized = false;
        this.result = null;
        this.attempt = 0;
        this.activeLineIndex = -1;
        this.lastLineIndexSeen = -1;
        this.pendingOnset = null;
        this.pitchHistory = [];
        this.stats = freshStats();
        this.lineResults = [];
        this.currentLineIndex = -1;
        this.currentLineStats = null;
    }

    configure({ songKey, lines, duration }) {
        const nextDuration = isFiniteNumber(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY;
        const normalized = normalizeLyricLines(lines, nextDuration);
        const signature = `${normalized.length}|${normalized[0]?.start ?? ''}|${normalized[0]?.end ?? ''}|${normalized.at(-1)?.start ?? ''}|${normalized.at(-1)?.end ?? ''}|${nextDuration}`;
        const changed = String(songKey ?? '') !== this.songKey || signature !== this.songSignature;
        this.songKey = String(songKey ?? '');
        this.duration = nextDuration;
        this.lines = normalized;
        this.songSignature = signature;
        if (changed) this._resetStats({ at: this.lastUpdateTime ?? 0 });
        return changed;
    }

    _resetStats({ at = 0 } = {}) {
        this.attempt += 1;
        this.stats = freshStats();
        this.result = null;
        this.finalized = false;
        this.pitchHistory = [];
        this.pendingOnset = null;
        this.lastPushTime = null;
        this.lastUpdateTime = isFiniteNumber(at) ? at : 0;
        this.lineResults = [];
        this.currentLineIndex = -1;
        this.currentLineStats = null;
        this.lastLineIndexSeen = findLineIndex(this.lines, this.lastUpdateTime);
        this.activeLineIndex = this.lastLineIndexSeen;
        this.playing = false;
    }

    /** Start a fresh attempt at the current playback position. */
    restart(at = this.lastUpdateTime ?? 0) {
        this._resetStats({ at });
        return this.snapshot();
    }

    setSensitivity(value) {
        if (isFiniteNumber(value)) this.sensitivity = clamp(value, 0.4, 3);
    }

    _startLine(index, time, { countOnset = true } = {}) {
        const line = this.lines[index];
        if (!line) return false;
        this.currentLineIndex = index;
        this.currentLineStats = freshStats();
        if (countOnset) {
            this.stats.onsetTotal += 1;
            this.currentLineStats.onsetTotal += 1;
            this.pendingOnset = { index, deadline: Math.max(time + 0.35, line.start + 0.95) };
        } else {
            this.pendingOnset = null;
        }
        return true;
    }

    _completeCurrentLine(at = this.lastUpdateTime ?? 0) {
        const index = this.currentLineIndex;
        const stats = this.currentLineStats;
        if (index < 0 || !stats) return null;
        const line = this.lines[index];
        this.currentLineIndex = -1;
        this.currentLineStats = null;
        if (!line) return null;
        const metrics = scoreStats(stats);
        const noVoiceThreshold = Math.min(0.3, Math.max(0.15, (line.end - line.start) * 0.12));
        const noVoice = stats.voicedTime < noVoiceThreshold;
        const result = {
            lineIndex: index,
            lineNumber: index + 1,
            lineText: line.text,
            start: line.start,
            end: line.end,
            at: isFiniteNumber(at) ? at : line.end,
            score: noVoice ? 0 : round1(metrics.raw),
            grade: noVoice ? 'D' : gradeFor(metrics.raw),
            breakdown: metrics.breakdown,
            noVoice,
            inLineTime: round1(stats.inLineTime),
            voicedTime: round1(stats.voicedTime),
        };
        this.lineResults.push(result);
        return result;
    }

    /**
     * Advance song state. Call once per animation frame. Does not itself add
     * score; pushAudio() contributes microphone samples at roughly 20 Hz.
     */
    update({ time, playing, songKey, lines, duration } = {}) {
        if (isFiniteNumber(songKey) || typeof songKey === 'string' || typeof lines !== 'undefined' || typeof duration !== 'undefined') {
            this.configure({ songKey: songKey ?? this.songKey, lines: lines ?? this.lines, duration: duration ?? this.duration });
        }
        if (!isFiniteNumber(time)) return this.snapshot();
        if (this.lastUpdateTime !== null) {
            const delta = time - this.lastUpdateTime;
            // Backward seek, replay, or a big forward jump starts a clean attempt.
            if (delta < -0.2 || delta > 1.8) this._resetStats({ at: time });
        } else {
            this.lastUpdateTime = time;
        }

        this.lastUpdateTime = time;
        this.playing = Boolean(playing);

        if (this.finalized) {
            this.activeLineIndex = Math.max(0, this.lines.length - 1);
            return this.snapshot();
        }

        const index = findLineIndex(this.lines, time);
        if (!this.playing) {
            this.activeLineIndex = index;
            this.lastLineIndexSeen = index;
            this.pendingOnset = null;
            return this.snapshot();
        }

        if (this.currentLineIndex >= 0 && this.currentLineIndex !== index) {
            this._completeCurrentLine(time);
        }
        this.activeLineIndex = index;
        if (index >= 0 && this.currentLineIndex !== index) {
            this._startLine(index, time, { countOnset: this.lastLineIndexSeen !== index });
        }
        this.lastLineIndexSeen = index;
        if (this.pendingOnset && time > this.pendingOnset.deadline) this.pendingOnset = null;

        if (this.lines.length > 0) {
            const last = this.lines[this.lines.length - 1];
            const durationTrigger = Number.isFinite(this.duration) && this.duration > last.start + 0.15
                ? this.duration - 0.1
                : Number.POSITIVE_INFINITY;
            const threshold = Math.min(last.end + this.finalizeGrace, durationTrigger);
            if (time >= threshold && time > last.start + 0.15) this.finalize();
        }
        return this.snapshot();
    }

    /**
     * Feed one microphone analysis frame taken while the song was at `time`.
     * rms is raw microphone RMS; sensitivity is applied here.
     */
    pushAudio(frame, time) {
        if (this.finalized || !this.playing || !isFiniteNumber(time)) return this.snapshot();
        const index = this.activeLineIndex;
        if (index < 0 || index >= this.lines.length) return this.snapshot();
        const line = this.lines[index];
        if (time < line.start - 0.02 || time >= line.end + 0.05) return this.snapshot();

        const elapsed = this.lastPushTime === null ? null : time - this.lastPushTime;
        if (elapsed !== null && elapsed >= 0.015 && elapsed < 0.25) {
            this.lastPushTime = time;
        } else {
            this.lastPushTime = time;
        }
        const dt = elapsed !== null && elapsed >= 0.015 && elapsed < 0.25
            ? Math.min(0.12, elapsed)
            : this.sampleInterval;
        const lineStats = this.currentLineStats;
        this.stats.inLineTime += dt;
        if (lineStats) lineStats.inLineTime += dt;

        const rms = isFiniteNumber(frame?.rms) ? frame.rms * this.sensitivity : 0;
        const hz = isFiniteNumber(frame?.hz) ? frame.hz : null;
        const clarity = isFiniteNumber(frame?.clarity) ? frame.clarity : 0;
        const voiced = rms >= this.gate && hz !== null && hz >= 70 && hz <= 1100 && clarity >= 0.48;

        if (this.pendingOnset && this.pendingOnset.index === index) {
            if (voiced) {
                this.stats.onsetHit += 1;
                if (lineStats) lineStats.onsetHit += 1;
                this.pendingOnset = null;
            } else if (time > this.pendingOnset.deadline) {
                this.pendingOnset = null;
            }
        }

        if (!voiced) {
            this.stats.silenceTime += dt;
            this.stats.goodStreak = 0;
            this.stats.lastLevel = clamp(rms / 0.08, 0, 1);
            if (lineStats) {
                lineStats.silenceTime += dt;
                lineStats.lastLevel = clamp(rms / 0.08, 0, 1);
            }
            if (this.stats.silenceTime > 0.9 && this.stats.combo > 0) {
                this.stats.combo = 0;
                this.stats.comboEvents += 1;
            }
            return this.snapshot();
        }

        const midi = hzToMidi(hz);
        this.pitchHistory.push(midi);
        if (this.pitchHistory.length > this.pitchWindow) this.pitchHistory.shift();
        const target = this.pitchHistory.length >= 3 ? median(this.pitchHistory) : midi;
        let delta = midi - target;
        // Fold octave jumps so a deliberate octave shift is not punished as being off-key.
        delta = ((delta + 6) % 12 + 12) % 12 - 6;
        const cents = Math.abs(delta) * 100;
        const stability = cents <= 25 ? 1 : cents >= 85 ? 0 : 1 - (cents - 25) / 60;

        let levelScore = 0.45 + 0.55 * clamp(rms / 0.018, 0, 1);
        if (rms > 0.35) levelScore *= clamp(1 - (rms - 0.35) / 0.45 * 0.45, 0.55, 1);

        const referenceMidi = isFiniteNumber(frame?.referenceMidi) ? frame.referenceMidi : null;
        const referenceConfidence = clamp(Number(frame?.referenceConfidence) || 0, 0, 1);
        const hasReference = referenceMidi !== null && referenceMidi >= 24 && referenceMidi <= 108 && referenceConfidence >= 0.55;
        let referenceMatch = null;
        if (hasReference) {
            let referenceDelta = midi - referenceMidi;
            // Singers may transpose by an octave (and spectrum estimates can make
            // octave errors), so compare pitch classes rather than absolute octave.
            referenceDelta = ((referenceDelta + 6) % 12 + 12) % 12 - 6;
            const referenceCents = Math.abs(referenceDelta) * 100;
            referenceMatch = referenceCents <= 55 ? 1 : referenceCents >= 190 ? 0 : 1 - (referenceCents - 55) / 135;
        }
        const applyVoiced = (target) => {
            target.voicedTime += dt;
            target.stabilitySum += stability * dt;
            target.levelSum += levelScore * dt;
            target.silenceTime = 0;
            target.lastCents = cents;
            target.lastPitchHz = hz;
            target.lastLevel = clamp(rms / 0.08, 0, 1);
            if (cents <= 45) target.goodTime += dt;
            if (hasReference) {
                target.referenceTime += dt;
                target.referenceMatchSum += referenceMatch * dt;
                target.referenceConfidenceSum += referenceConfidence * dt;
                target.referenceFrames += 1;
            }
        };
        applyVoiced(this.stats);
        if (lineStats) applyVoiced(lineStats);

        if (stability >= 0.78) {
            this.stats.goodStreak += dt;
            this.stats.poorTime = 0;
            while (this.stats.goodStreak >= 0.25) {
                this.stats.goodStreak -= 0.25;
                this.stats.combo += 1;
                this.stats.maxCombo = Math.max(this.stats.maxCombo, this.stats.combo);
                this.stats.comboEvents += 1;
            }
        } else {
            this.stats.goodStreak = 0;
            if (stability < 0.25) {
                this.stats.poorTime += dt;
                if (this.stats.poorTime >= 0.55 && this.stats.combo > 0) {
                    this.stats.combo = 0;
                    this.stats.poorTime = 0;
                    this.stats.comboEvents += 1;
                }
            } else {
                this.stats.poorTime = 0;
            }
        }
        return this.snapshot();
    }

    finalize() {
        if (this.finalized) return this.result;
        if (this.currentLineIndex >= 0) this._completeCurrentLine(this.lastUpdateTime ?? 0);
        const s = this.stats;
        const metrics = scoreStats(s);
        const noVoice = s.voicedTime < 0.45;
        const score = noVoice ? 0 : round1(metrics.raw);
        this.result = {
            score,
            grade: gradeFor(score),
            breakdown: metrics.breakdown,
            combo: s.combo,
            maxCombo: s.maxCombo,
            inLineTime: round1(s.inLineTime),
            voicedTime: round1(s.voicedTime),
            onsetHit: s.onsetHit,
            onsetTotal: s.onsetTotal,
            lineResults: this.lineResults.slice(),
            scoredLines: this.lineResults.length,
            noVoice,
            finalized: true,
        };
        this.finalized = true;
        return this.result;
    }

    snapshot() {
        if (this.finalized && this.result) {
            return {
                ...this.result,
                attempt: this.attempt,
                liveScore: null,
                combo: this.result.maxCombo,
                finalCombo: this.result.maxCombo,
                activeLineIndex: Math.max(0, this.lines.length - 1),
                currentPitchHz: this.stats.lastPitchHz,
                currentCents: this.stats.lastCents,
                level: this.stats.lastLevel,
                lineResults: this.lineResults.slice(),
                lastLineResult: this.lineResults[this.lineResults.length - 1] ?? null,
            };
        }
        const s = this.stats;
        const metrics = scoreStats(s);
        const enough = s.inLineTime >= 0.7 && s.voicedTime >= 0.45;
        const liveScore = enough ? metrics.raw : null;
        return {
            score: null,
            attempt: this.attempt,
            liveScore,
            grade: liveScore === null ? '--' : gradeFor(liveScore),
            breakdown: metrics.breakdown,
            combo: s.combo,
            maxCombo: s.maxCombo,
            comboEvents: s.comboEvents,
            inLineTime: s.inLineTime,
            voicedTime: s.voicedTime,
            onsetHit: s.onsetHit,
            onsetTotal: s.onsetTotal,
            noVoice: s.voicedTime < 0.45,
            finalized: false,
            activeLineIndex: this.activeLineIndex,
            currentPitchHz: s.lastPitchHz,
            currentCents: s.lastCents,
            level: s.lastLevel,
            lineResults: this.lineResults.slice(),
            lastLineResult: this.lineResults[this.lineResults.length - 1] ?? null,
        };
    }
}
