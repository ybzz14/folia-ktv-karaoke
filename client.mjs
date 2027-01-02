// ktv-karaoke/client.mjs
// Folia (Folium 2 / Folia 0.8.x) KTV lyric stage with microphone scoring.
// No network access, no third-party libraries, no host file access.

import {
    KaraokeScoreEngine,
    PitchDetector,
    ReferencePitchTracker,
    clamp,
    estimatePitchFromSpectrum,
    findLineIndex,
    gradeFor,
    hzToMidi,
    midiToHz,
    normalizeLyricLines,
    noteNameFromMidi,
    round1,
} from './scoring.mjs';

const VISUALIZER_ID = 'stage';
const MODE_ID = 'ktv-karaoke';
const DEFAULT_PREFS = Object.freeze({
    sensitivity: 1,
    showTranslation: true,
    showPitch: true,
    neon: true,
    monitor: false,
});
const MONITOR_GAIN = 0.8;
const MAX_HIGH_SCORES = 5;
const MAX_SONG_HISTORY = 160;
const FONT = '"Microsoft YaHei UI","Microsoft YaHei","Noto Sans SC","PingFang SC","Segoe UI",sans-serif';
const NUM_FONT = '"Bahnschrift","DIN Alternate","Segoe UI","Microsoft YaHei UI",sans-serif';
const TAU = Math.PI * 2;
const BAR_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3.2" width="6" height="10.6" rx="3"/><path d="M5.5 10.8a6.5 6.5 0 0 0 13 0"/><path d="M12 17.3V21"/><path d="M8.5 21h7"/><path d="M19.1 3.4l.62 1.72 1.72.62-1.72.62-.62 1.72-.62-1.72-1.72-.62 1.72-.62.62-1.72z" fill="currentColor" stroke="none"/></svg>';

const STYLE = `
.ktv-root{position:absolute;inset:0;overflow:hidden;background:#050714;color:#fff;font-family:${FONT};--ktv-gold:#ffd36e;--ktv-cyan:#67f5e8;--ktv-pink:#ff6f9d;isolation:isolate;pointer-events:none}
.ktv-root *{box-sizing:border-box}
.ktv-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.ktv-topbar{position:absolute;top:16px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;z-index:7;pointer-events:none}
.ktv-pill{pointer-events:auto;display:inline-flex;align-items:center;justify-content:center;gap:7px;height:34px;padding:0 14px;border-radius:999px;border:1px solid rgba(255,255,255,.18);background:rgba(7,12,29,.64);color:#fff;font:600 12px/1 ${FONT};letter-spacing:.03em;cursor:pointer;box-shadow:0 8px 26px rgba(0,0,0,.26);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);transition:border-color .18s,background .18s,transform .18s,opacity .18s}
.ktv-pill:hover{border-color:rgba(255,211,110,.65);background:rgba(17,24,51,.78)}
.ktv-pill:active{transform:scale(.97)}
.ktv-pill:focus-visible,.ktv-panel button:focus-visible,.ktv-panel input:focus-visible,.ktv-result button:focus-visible{outline:2px solid var(--ktv-gold);outline-offset:2px}
.ktv-pill:disabled{opacity:.62;cursor:wait}
.ktv-mic[data-state="active"]{border-color:rgba(103,245,232,.63);background:rgba(8,52,56,.72)}
.ktv-mic[data-state="error"]{border-color:rgba(255,125,146,.62);background:rgba(65,18,39,.75)}
.ktv-dot{width:7px;height:7px;border-radius:50%;background:#94a3b8;flex:0 0 auto;box-shadow:0 0 0 0 rgba(103,245,232,0)}
.ktv-mic[data-state="active"] .ktv-dot{background:var(--ktv-cyan);box-shadow:0 0 12px rgba(103,245,232,.9);animation:ktvMicPulse 1.8s ease-in-out infinite}
.ktv-mic[data-state="requesting"] .ktv-dot{background:var(--ktv-gold);animation:ktvMicPulse .9s ease-in-out infinite}
.ktv-mic[data-state="error"] .ktv-dot{background:#ff7a91}
.ktv-gear{width:34px;padding:0;font-size:16px;line-height:1}
.ktv-panel{position:absolute;top:64px;left:50%;transform:translateX(-50%);width:min(324px,calc(100% - 28px));padding:16px 16px 14px;border:1px solid rgba(255,255,255,.15);border-radius:17px;background:rgba(8,14,32,.95);box-shadow:0 22px 70px rgba(0,0,0,.6),0 0 0 1px rgba(255,211,110,.05) inset;backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);color:#eef2ff;text-align:left;z-index:22;pointer-events:auto;font:13px/1.5 ${FONT}}
.ktv-panel[hidden],.ktv-toast[hidden],.ktv-result[hidden],.ktv-fatal[hidden]{display:none!important}
.ktv-panel-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
.ktv-panel-head strong{font-size:14px;letter-spacing:.06em;color:#fff2c9}
.ktv-iconbtn{width:28px;height:28px;padding:0;border:1px solid rgba(255,255,255,.15);border-radius:9px;background:rgba(255,255,255,.05);color:#fff;font:18px/1 ${FONT};cursor:pointer}
.ktv-field{display:block;margin:0 0 12px}
.ktv-field>span{display:flex;justify-content:space-between;align-items:center;margin-bottom:7px;color:#dbe3ff;font-size:12px}
.ktv-field b{color:var(--ktv-gold);font:600 12px ${NUM_FONT};letter-spacing:.03em}
.ktv-field input[type=range]{display:block;width:100%;height:4px;margin:7px 0 2px;accent-color:#ffc95b;cursor:pointer}
.ktv-check{display:flex;align-items:center;gap:8px;margin:8px 0;font-size:12.5px;color:#dbe3ff;cursor:pointer}
.ktv-check input{width:15px;height:15px;margin:0;accent-color:#ffc95b}
.ktv-hint{margin:-3px 0 9px;color:rgba(255,220,169,.62);font-size:10.5px;line-height:1.55}
.ktv-panel .ktv-secondary,.ktv-result .ktv-secondary,.ktv-result .ktv-primary,.ktv-panel .ktv-primary{height:36px;padding:0 16px;border-radius:10px;font:600 12.5px/1 ${FONT};cursor:pointer;transition:transform .16s,filter .16s,background .16s}
.ktv-result .ktv-primary,.ktv-panel .ktv-primary{border:0;background:linear-gradient(135deg,#ffe195,#ffac58 55%,#ff7c88);color:#271608;box-shadow:0 8px 24px rgba(255,164,83,.26)}
.ktv-secondary{border:1px solid rgba(255,255,255,.19);background:rgba(255,255,255,.055);color:#eaf0ff}
.ktv-primary:hover,.ktv-secondary:hover{filter:brightness(1.08);transform:translateY(-1px)}
.ktv-panel>.ktv-secondary{width:100%;margin-top:10px}
.ktv-note{margin:11px 0 0;color:rgba(226,233,255,.48);font-size:11px;line-height:1.65;text-align:left}
.ktv-toast{position:absolute;top:62px;left:50%;transform:translateX(-50%);z-index:24;max-width:min(450px,calc(100% - 28px));padding:10px 15px;border-radius:12px;border:1px solid rgba(255,255,255,.17);background:rgba(15,22,46,.95);color:#eaf0ff;font:12px/1.65 ${FONT};text-align:center;box-shadow:0 12px 38px rgba(0,0,0,.4);pointer-events:none;backdrop-filter:blur(12px)}
.ktv-toast[data-type="success"]{border-color:rgba(103,245,232,.45);background:rgba(8,48,49,.94)}
.ktv-toast[data-type="error"]{border-color:rgba(255,125,146,.55);background:rgba(65,17,37,.95)}
.ktv-line-score{position:absolute;z-index:9;display:flex;align-items:baseline;gap:8px;padding:8px 13px;border:1px solid rgba(255,213,120,.52);border-radius:14px;background:linear-gradient(135deg,rgba(27,24,51,.94),rgba(9,17,38,.94));box-shadow:0 14px 36px rgba(0,0,0,.42),0 0 24px rgba(255,192,87,.1);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);pointer-events:none;white-space:nowrap;transition:opacity .35s ease,transform .35s ease;will-change:opacity,transform}
.ktv-line-score[hidden]{display:none!important}
.ktv-line-score-kicker{font:600 11px/1 ${FONT};color:rgba(255,225,169,.82);letter-spacing:.08em}
.ktv-line-score strong{font:700 28px/1 ${NUM_FONT};letter-spacing:-.02em;color:#ffe29a;text-shadow:0 0 18px rgba(255,177,84,.3)}
.ktv-line-score-grade{display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:24px;padding:0 7px;border-radius:8px;border:1px solid rgba(255,213,120,.4);color:#ffe8b3;font:700 14px/1 ${NUM_FONT}}
.ktv-result{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(2,4,15,.66);backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);pointer-events:auto}
.ktv-result-card{width:min(474px,100%);max-height:100%;overflow:auto;padding:25px 27px 21px;border:1px solid rgba(255,211,110,.4);border-radius:23px;background:linear-gradient(155deg,rgba(25,29,61,.985),rgba(9,15,38,.985));box-shadow:0 34px 110px rgba(0,0,0,.75),0 0 70px rgba(255,183,80,.12);text-align:center}
.ktv-result-kicker{color:rgba(255,226,164,.82);font-size:12px;font-weight:600;letter-spacing:.22em}
.ktv-result-scoreline{display:flex;align-items:center;justify-content:center;gap:16px;margin-top:2px}
.ktv-result-score{font:700 clamp(58px,10vw,82px)/1.08 ${NUM_FONT};letter-spacing:-.035em;background:linear-gradient(180deg,#fff4bd 0%,#ffc75f 52%,#ff8c78 100%);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 0 20px rgba(255,190,91,.22))}
.ktv-result-grade{display:inline-flex;align-items:center;justify-content:center;min-width:62px;height:46px;padding:0 12px;border-radius:15px;background:linear-gradient(135deg,rgba(255,224,145,.2),rgba(255,126,143,.16));border:1px solid rgba(255,213,120,.43);color:#ffe3a0;font:700 21px/1 ${NUM_FONT};letter-spacing:.05em}
.ktv-result-comment{margin:6px 0 17px;color:#eef2ff;font-size:14px;line-height:1.65}
.ktv-result-metrics{display:flex;flex-direction:column;gap:10px;text-align:left;margin:0 auto 16px;max-width:350px}
.ktv-metric{display:grid;grid-template-columns:62px 1fr 37px;align-items:center;gap:10px;color:rgba(231,238,255,.72);font-size:12px}
.ktv-metric b{text-align:right;color:#fff0c5;font:600 12px ${NUM_FONT}}
.ktv-bar{height:6px;border-radius:999px;background:rgba(255,255,255,.1);overflow:hidden}
.ktv-bar i{display:block;height:100%;width:0;border-radius:inherit;background:linear-gradient(90deg,#65f3e5,#ffce68 62%,#ff8594);transition:width .55s cubic-bezier(.2,.8,.2,1)}
.ktv-result-meta{min-height:22px;margin:0 0 15px;color:rgba(255,226,164,.83);font-size:12px;line-height:1.6}
.ktv-result-actions{display:flex;justify-content:center;gap:10px;flex-wrap:wrap}
.ktv-result-actions .ktv-primary,.ktv-result-actions .ktv-secondary{min-width:122px}
.ktv-result .ktv-note{margin-top:14px;text-align:center;font-size:10.5px;line-height:1.55}
.ktv-sr{position:absolute!important;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.ktv-fatal{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;color:#ffdfae;background:#080c1c;font:14px/1.7 ${FONT};pointer-events:none;z-index:40}
.ktv-root[data-static="true"] .ktv-topbar,.ktv-root[data-static="true"] .ktv-panel,.ktv-root[data-static="true"] .ktv-toast,.ktv-root[data-static="true"] .ktv-result{display:none!important}
@media (max-width:560px){.ktv-result-card{padding:21px 18px 18px}.ktv-result-scoreline{gap:10px}.ktv-result-grade{min-width:54px;height:42px;font-size:19px}.ktv-metric{grid-template-columns:58px 1fr 34px;gap:8px}}
@keyframes ktvMicPulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.45);opacity:.55}}
`;

const MARKUP = `
<style>${STYLE}</style>
<canvas class="ktv-canvas" data-ktv="canvas" aria-hidden="true"></canvas>
<div class="ktv-topbar" data-ktv="topbar">
  <button type="button" class="ktv-pill ktv-mic" data-ktv="mic" data-state="idle" aria-pressed="false" aria-label="开启麦克风演唱评分" title="开启麦克风演唱评分"><span class="ktv-dot" aria-hidden="true"></span><span data-ktv="mic-label">开启麦克风</span></button>
  <button type="button" class="ktv-pill ktv-gear" data-ktv="settings" aria-label="K歌设置" aria-expanded="false" title="K歌设置">⚙</button>
</div>
<div class="ktv-line-score" data-ktv="line-score" role="status" hidden>
  <span class="ktv-line-score-kicker">本句得分</span>
  <strong data-ktv="line-score-value">--</strong>
  <span class="ktv-line-score-grade" data-ktv="line-score-grade">--</span>
</div>
<div class="ktv-toast" data-ktv="toast" role="status" hidden></div>
<aside class="ktv-panel" data-ktv="panel" aria-label="K歌设置" hidden>
  <div class="ktv-panel-head"><strong>K 歌设置</strong><button type="button" class="ktv-iconbtn" data-ktv="panel-close" aria-label="关闭设置">×</button></div>
  <label class="ktv-field"><span>麦克风灵敏度 <b data-ktv="sens-value">1.0×</b></span><input type="range" min="0.5" max="2.5" step="0.1" value="1" data-ktv="sensitivity" aria-label="麦克风灵敏度"></label>
  <label class="ktv-check"><input type="checkbox" data-ktv="showTranslation" checked><span>显示翻译</span></label>
  <label class="ktv-check"><input type="checkbox" data-ktv="showPitch" checked><span>显示音高轨迹</span></label>
  <label class="ktv-check"><input type="checkbox" data-ktv="neon" checked><span>霓虹舞台灯光</span></label>
  <label class="ktv-check"><input type="checkbox" data-ktv="monitor"><span>耳机耳返</span></label>
  <p class="ktv-hint">开启后把麦克风声音实时送到当前默认输出设备。请佩戴耳机，外放可能产生啸叫。</p>
  <button type="button" class="ktv-secondary" data-ktv="restart">重新评分</button>
  <p class="ktv-note">评分依据：音准 45%（麦克风稳定度 + 原曲音高参考）、歌词节拍覆盖 35%、人声气息 20%。原曲音高由播放频谱实时估计，仅作参考，也不是专业声乐评测。</p>
</aside>
<div class="ktv-result" data-ktv="result" hidden>
  <div class="ktv-result-card" role="dialog" aria-modal="false" aria-label="演唱评分结果">
    <div class="ktv-result-kicker">本曲演唱评分</div>
    <div class="ktv-result-scoreline"><span class="ktv-result-score" data-ktv="result-score">--</span><span class="ktv-result-grade" data-ktv="result-grade">--</span></div>
    <p class="ktv-result-comment" data-ktv="result-comment"></p>
    <div class="ktv-result-metrics">
      <div class="ktv-metric"><span>音准稳定</span><div class="ktv-bar"><i data-ktv="result-pitch"></i></div><b data-ktv="result-pitch-v">--</b></div>
      <div class="ktv-metric"><span>节拍跟进</span><div class="ktv-bar"><i data-ktv="result-rhythm"></i></div><b data-ktv="result-rhythm-v">--</b></div>
      <div class="ktv-metric"><span>气息控制</span><div class="ktv-bar"><i data-ktv="result-breath"></i></div><b data-ktv="result-breath-v">--</b></div>
    </div>
    <div class="ktv-result-meta" data-ktv="result-meta"></div>
    <div class="ktv-result-actions"><button type="button" class="ktv-primary" data-ktv="retry">重唱本首</button><button type="button" class="ktv-secondary" data-ktv="dismiss">继续欣赏</button></div>
    <p class="ktv-note">评分来自麦克风拾音与歌词时间轴，仅供娱乐。录音不会被保存或上传。</p>
  </div>
</div>
<div class="ktv-sr" data-ktv="live" aria-live="polite"></div>
<div class="ktv-fatal" data-ktv="fatal" hidden></div>
`;

const GRADE_LOOK = {
    SSS: { a: '#fff2a8', b: '#ff9a63', ink: '#3a2104' },
    SS: { a: '#ffe58b', b: '#ffac60', ink: '#3a2104' },
    S: { a: '#ffd267', b: '#ff876e', ink: '#371605' },
    A: { a: '#72f6e7', b: '#4bb9ff', ink: '#052334' },
    B: { a: '#88bcff', b: '#8a8cff', ink: '#09173b' },
    C: { a: '#c3b8ff', b: '#a990f6', ink: '#1d1241' },
    D: { a: '#aeb9cc', b: '#7e8aa3', ink: '#111827' },
    '--': { a: 'rgba(255,255,255,.12)', b: 'rgba(255,255,255,.06)', ink: '#e2e8f0' },
};

const COMMENTS = {
    SSS: '天籁开嗓，全场为你亮灯！',
    SS: '稳稳拿捏，KTV 麦霸就是你！',
    S: '唱得漂亮，离满分麦霸只差一步！',
    A: '很有味道，再放松一点会更稳。',
    B: '节奏在线，音准再亮一点就更好听。',
    C: '完整唱下来了，多练两遍进步飞快。',
    D: '下一遍靠近麦克风，放松跟着歌词唱。',
};

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

function songKeyFor(song, rawLines) {
    const title = String(song?.title ?? '').trim();
    const artist = String(song?.artist ?? '').trim();
    let key = '';
    if (song?.source && song?.id) key = `${song.source}:${song.id}`;
    else if (title) key = `${title}|${artist}`;
    else key = `untitled|${Array.isArray(rawLines) ? rawLines.length : 0}|${rawLines?.[0]?.startTime ?? 0}`;
    return key.slice(0, 160);
}

function formatScore(value) {
    return finite(value) ? value.toFixed(1) : '--';
}

function errorText(error) {
    const name = String(error?.name || '');
    if (name === 'NotAllowedError' || name === 'SecurityError') {
        return '麦克风权限被拒绝。请在 Windows 设置 → 隐私和安全性 → 麦克风 中允许桌面应用使用麦克风，再点“重试麦克风”。';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '没有找到可用的麦克风，请连接麦克风后再试。';
    if (name === 'NotReadableError' || name === 'TrackStartError') return '麦克风正被其他程序占用，请关闭占用麦克风的应用后再试。';
    if (name === 'NotSupportedError') return '当前环境不支持麦克风采集，请确认 Folia 已更新到 0.8.x 并使用桌面麦克风。';
    if (name === 'OverconstrainedError') return '麦克风不支持所需参数，请更换输入设备后再试。';
    return `麦克风开启失败：${String(error?.message || error || '未知错误')}`;
}

function pathRoundRect(c, x, y, w, h, r) {
    const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    c.beginPath();
    c.moveTo(x + radius, y);
    c.lineTo(x + w - radius, y);
    c.quadraticCurveTo(x + w, y, x + w, y + radius);
    c.lineTo(x + w, y + h - radius);
    c.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    c.lineTo(x + radius, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - radius);
    c.lineTo(x, y + radius);
    c.quadraticCurveTo(x, y, x + radius, y);
    c.closePath();
}

function drawSparkle(c, x, y, r, color = '#ffe6a3', alpha = 1) {
    if (r <= 0 || alpha <= 0) return;
    c.save();
    c.globalAlpha *= alpha;
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x, y - r);
    c.quadraticCurveTo(x + r * 0.18, y - r * 0.18, x + r, y);
    c.quadraticCurveTo(x + r * 0.18, y + r * 0.18, x, y + r);
    c.quadraticCurveTo(x - r * 0.18, y + r * 0.18, x - r, y);
    c.quadraticCurveTo(x - r * 0.18, y - r * 0.18, x, y - r);
    c.fill();
    c.restore();
}

function drawHeart(c, x, y, r, color = '#ff7596', alpha = 1) {
    c.save();
    c.globalAlpha *= alpha;
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x, y + r * 0.9);
    c.bezierCurveTo(x - r * 1.35, y + r * 0.1, x - r * 0.95, y - r * 0.85, x, y - r * 0.25);
    c.bezierCurveTo(x + r * 0.95, y - r * 0.85, x + r * 1.35, y + r * 0.1, x, y + r * 0.9);
    c.fill();
    c.restore();
}

function truncateText(c, text, maxWidth) {
    let value = String(text ?? '');
    if (c.measureText(value).width <= maxWidth) return value;
    while (value.length > 1 && c.measureText(`${value}…`).width > maxWidth) value = value.slice(0, -1);
    return `${value}…`;
}

function wrapPlainRows(c, text, fontSize, weight, maxWidth, maxLines = 2) {
    const clean = String(text ?? '').replace(/\r/g, '').trim();
    if (!clean) return { rows: [], font: fontSize, lineHeight: fontSize * 1.35 };
    let size = fontSize;
    let rows = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
        c.font = `${weight} ${size}px ${FONT}`;
        rows = [];
        for (const paragraph of clean.split('\n')) {
            let row = '';
            for (const ch of Array.from(paragraph)) {
                const test = row + ch;
                if (row && c.measureText(test).width > maxWidth) {
                    rows.push(row.trimEnd());
                    row = ch.trimStart();
                } else {
                    row = test;
                }
            }
            if (row.trim()) rows.push(row.trimEnd());
        }
        if (rows.length <= maxLines) break;
        size *= 0.9;
    }
    if (rows.length > maxLines) {
        rows = rows.slice(0, maxLines);
        const last = rows[maxLines - 1];
        if (last && c.measureText(`${last}…`).width > maxWidth) {
            let trimmed = last;
            while (trimmed.length > 1 && c.measureText(`${trimmed}…`).width > maxWidth) trimmed = trimmed.slice(0, -1);
            rows[maxLines - 1] = `${trimmed}…`;
        } else if (last) {
            rows[maxLines - 1] = `${last}…`;
        }
    }
    return { rows, font: size, lineHeight: size * 1.35 };
}

function readTranslation(raw) {
    const value = raw?.translation;
    if (typeof value === 'string') return value.trim();
    if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim()).filter(Boolean).join(' / ');
    return '';
}

/**
 * Mount the live KTV stage. Exported separately so a deterministic harness can
 * exercise the real UI with a mocked Folia context.
 */
export function mountKaraoke(folium, container, ctx) {
    const doc = container.ownerDocument || document;
    const win = doc.defaultView || window;
    const staticMode = Boolean(ctx?.staticMode);
    const root = doc.createElement('section');
    root.className = 'ktv-root';
    root.dataset.static = staticMode ? 'true' : 'false';
    root.innerHTML = MARKUP;
    container.appendChild(root);

    const pick = (name) => root.querySelector(`[data-ktv="${name}"]`);
    const canvas = pick('canvas');
    const c2d = canvas.getContext('2d', { alpha: false });
    const micButton = pick('mic');
    const micLabel = pick('mic-label');
    const settingsButton = pick('settings');
    const panel = pick('panel');
    const toast = pick('toast');
    const resultEl = pick('result');
    const lineScoreEl = pick('line-score');
    const lineScoreValueEl = pick('line-score-value');
    const lineScoreGradeEl = pick('line-score-grade');
    const liveEl = pick('live');
    const fatalEl = pick('fatal');
    const sensInput = pick('sensitivity');
    const sensValue = pick('sens-value');
    const translationInput = pick('showTranslation');
    const pitchInput = pick('showPitch');
    const neonInput = pick('neon');
    const monitorInput = pick('monitor');
    const metricFields = {
        pitch: { bar: pick('result-pitch'), value: pick('result-pitch-v') },
        rhythm: { bar: pick('result-rhythm'), value: pick('result-rhythm-v') },
        breath: { bar: pick('result-breath'), value: pick('result-breath-v') },
    };

    let disposed = false;
    let width = 960;
    let height = 540;
    let dpr = 1;
    let lastFrameTs = 0;
    let lastTime = 0;
    let prefs = { ...DEFAULT_PREFS };
    let prefsTouched = false;
    let savePrefsTimer = 0;
    let scores = {};
    let scoresReady = Promise.resolve();
    let bestScore = null;
    let resultToken = 0;
    let currentResult = null;
    let presentedFinalized = false;
    let panelOpen = false;
    let resultVisible = false;
    let toastTimer = 0;
    let comboPulse = 0;
    let linePulse = 0;
    let lastAttempt = -1;
    let lastActiveLine = -2;
    let lastComboEvents = 0;
    let pendingRetry = null;
    let displayScore = null;
    let ariaKey = '';
    let lastAriaAt = 0;
    let displayTone = 0;
    let noisePhase = 0;

    const pitchLane = [];
    const referenceLane = [];
    const bursts = [];
    const referenceTracker = new ReferencePitchTracker({ minConfidence: 0.28, jumpSemitones: 7 });
    let referenceSnapshot = { midi: null, hz: null, confidence: 0, at: null };
    let hostSampleRate = 0;
    let nextReferenceSampleAt = 0;
    let lastLineResultCount = 0;
    let lineScorePopup = null;
    const mic = {
        state: 'idle',
        stream: null,
        audioCtx: null,
        source: null,
        analyser: null,
        monitorGain: null,
        monitorConnected: false,
        detector: null,
        buffer: null,
        lastSampleAt: 0,
        lastError: '',
        error: '',
    };

    let linesRef = null;
    let normalized = [];
    let songKey = '';
    let songSignature = '';
    let duration = Number.POSITIVE_INFINITY;
    const engine = new KaraokeScoreEngine({ sensitivity: prefs.sensitivity });

    // Deterministic stage lights / dust so previews and live frames share the same look.
    let rngState = 0x9e3779b9;
    const random = () => {
        rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
        return rngState / 0xffffffff;
    };
    const stars = Array.from({ length: 38 }, (_, i) => ({
        x: random(),
        y: random() * 0.86 + 0.04,
        r: 1 + random() * 2.8,
        phase: random() * TAU,
        speed: 0.28 + random() * 0.75,
        hue: i % 4,
        drift: 4 + random() * 12,
    }));

    function showFatal(message) {
        fatalEl.textContent = message;
        fatalEl.hidden = false;
    }

    function readTime() {
        try {
            const clock = ctx.lyricTime ?? ctx.currentTime;
            if (typeof clock === 'number') return clock;
            if (typeof clock === 'function') return Number(clock());
            if (clock && typeof clock.get === 'function') return Number(clock.get());
        } catch { /* ignore */ }
        return NaN;
    }

    function readDuration() {
        try {
            const value = ctx.getDuration?.();
            if (finite(value) && value > 0) return value;
        } catch { /* ignore */ }
        return Number.POSITIVE_INFINITY;
    }

    function readPlaying() {
        try {
            if (typeof ctx.isPaused === 'function') return !ctx.isPaused();
            if (typeof ctx.paused === 'boolean') return !ctx.paused;
        } catch { /* ignore */ }
        return true;
    }

    function readAudio() {
        let power = 0;
        let spectrum = null;
        let bands = null;
        try {
            const audio = ctx.audio;
            if (audio) {
                const p = Number(audio.getPower?.());
                if (finite(p)) power = clamp(p, 0, 1);
                const s = audio.getSpectrum?.();
                if (s && typeof s.length === 'number' && s.length > 0) spectrum = s;
                bands = audio.getBands?.() ?? null;
            }
        } catch { /* ignore */ }
        return { power, spectrum, bands };
    }

    function getHostSampleRate() {
        const micRate = Number(mic.audioCtx?.sampleRate);
        if (finite(micRate) && micRate >= 8000) return micRate;
        if (finite(hostSampleRate) && hostSampleRate >= 8000) return hostSampleRate;
        hostSampleRate = 48000;
        try {
            const AudioCtor = win.AudioContext || win.webkitAudioContext;
            if (AudioCtor) {
                const probe = new AudioCtor();
                const rate = Number(probe.sampleRate);
                if (finite(rate) && rate >= 8000) hostSampleRate = rate;
                try { void probe.close?.(); } catch { /* ignore */ }
            }
        } catch { /* the default 48 kHz fallback still keeps the guide usable */ }
        return hostSampleRate;
    }

    function sampleReference(time, playing, audio) {
        if (staticMode || disposed) return;
        if (!playing || !finite(time)) {
            referenceSnapshot = referenceTracker.snapshot(time);
            return;
        }
        const now = win.performance?.now?.() ?? Date.now();
        if (now < nextReferenceSampleAt) return;
        nextReferenceSampleAt = now + 80;
        const spectrum = audio?.spectrum;
        if (!spectrum || spectrum.length < 16) {
            referenceSnapshot = referenceTracker.snapshot(time);
            return;
        }
        const estimate = estimatePitchFromSpectrum(spectrum, getHostSampleRate(), { minMidi: 48, maxMidi: 84 });
        referenceSnapshot = referenceTracker.push(estimate, time);
        const laneMidi = referenceSnapshot.midi ?? (estimate.confidence >= 0.2 ? estimate.midi : null);
        if (laneMidi !== null && finite(laneMidi)) {
            referenceLane.push({ t: time, midi: laneMidi, confidence: estimate.confidence });
            while (referenceLane.length > 0 && time - referenceLane[0].t > 9.5) referenceLane.shift();
            if (referenceLane.length > 240) referenceLane.splice(0, referenceLane.length - 240);
        }
    }

    function showLineScore(result, now) {
        if (!result || staticMode) return;
        lineScorePopup = { result, at: now };
        lineScoreValueEl.textContent = formatScore(result.score);
        lineScoreGradeEl.textContent = result.grade ?? '--';
        lineScoreEl.hidden = false;
        lineScoreEl.style.opacity = '1';
        lineScoreEl.style.transform = 'translateY(0) scale(1)';
        lineScoreEl.dataset.grade = result.grade ?? '--';
        lineScoreEl.dataset.lineNumber = String(result.lineNumber ?? (Number.isFinite(result.lineIndex) ? result.lineIndex + 1 : ''));
    }

    function hideLineScore() {
        lineScorePopup = null;
        lineScoreEl.hidden = true;
        lineScoreEl.style.opacity = '0';
    }

    function positionLineScore(m, now) {
        if (!lineScorePopup || lineScoreEl.hidden) return;
        const age = Math.max(0, (now - lineScorePopup.at) / 1000);
        if (age >= 3.4 || resultVisible) {
            hideLineScore();
            return;
        }
        const fade = age > 2.9 ? clamp((3.4 - age) / 0.5, 0, 1) : 1;
        lineScoreEl.style.opacity = String(fade);
        lineScoreEl.style.transform = `translateY(${Math.max(0, 1 - fade) * 5}px) scale(${0.96 + 0.04 * fade})`;
        const popW = lineScoreEl.offsetWidth || 176;
        const left = m.wide ? m.w - m.margin - popW - 4 : Math.max(8, (m.w - popW) / 2);
        const top = Math.max(8, m.laneY - 48);
        lineScoreEl.style.left = `${left}px`;
        lineScoreEl.style.top = `${top}px`;
    }

    function showToast(message, type = 'info', durationMs = 3200) {
        if (staticMode || disposed) return;
        window.clearTimeout(toastTimer);
        positionToast();
        toast.textContent = message;
        toast.dataset.type = type;
        toast.hidden = false;
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
        toastTimer = window.setTimeout(() => { toast.hidden = true; }, durationMs);
    }

    function positionToast() {
        if (panelOpen && !panel.hidden) {
            const top = Math.min(height - 76, panel.offsetTop + panel.offsetHeight + 10);
            toast.style.top = `${Math.max(54, top)}px`;
        } else {
            toast.style.top = '';
        }
    }

    function setPanel(open) {
        panelOpen = Boolean(open);
        panel.hidden = !panelOpen;
        settingsButton.setAttribute('aria-expanded', String(panelOpen));
        positionToast();
    }

    function syncPrefsUI() {
        sensInput.value = String(prefs.sensitivity);
        sensValue.textContent = `${prefs.sensitivity.toFixed(1)}×`;
        translationInput.checked = prefs.showTranslation;
        pitchInput.checked = prefs.showPitch;
        neonInput.checked = prefs.neon;
        monitorInput.checked = prefs.monitor;
    }

    function queueSavePrefs() {
        window.clearTimeout(savePrefsTimer);
        savePrefsTimer = window.setTimeout(() => {
            if (disposed) return;
            try {
                Promise.resolve(folium?.storage?.set?.('prefs', { ...prefs })).catch(() => {});
            } catch { /* storage is optional */ }
        }, 180);
    }

    async function loadPrefs() {
        try {
            const saved = await folium?.storage?.get?.('prefs');
            if (!saved || typeof saved !== 'object' || prefsTouched) return;
            prefs = {
                sensitivity: clamp(Number(saved.sensitivity) || DEFAULT_PREFS.sensitivity, 0.5, 2.5),
                showTranslation: saved.showTranslation !== false,
                showPitch: saved.showPitch !== false,
                neon: saved.neon !== false,
                monitor: saved.monitor === true,
            };
            engine.setSensitivity(prefs.sensitivity);
            applyMonitorRoute();
            syncPrefsUI();
        } catch { /* defaults are fine */ }
    }

    async function loadScores() {
        try {
            const saved = await folium?.storage?.get?.('highscores');
            if (saved && typeof saved === 'object' && !Array.isArray(saved)) scores = saved;
        } catch { /* memory-only scores are fine */ }
        bestScore = bestForSong(songKey);
    }

    function bestForSong(key) {
        const entries = Array.isArray(scores[key]) ? scores[key] : [];
        const value = Number(entries[0]?.score);
        return finite(value) ? value : null;
    }

    function persistScores() {
        try {
            Promise.resolve(folium?.storage?.set?.('highscores', { ...scores })).catch(() => {});
        } catch { /* ignore */ }
    }

    async function recordResult(result) {
        if (!result || result.noVoice || result.score <= 0) return { isRecord: false, previousBest: bestScore };
        await scoresReady;
        if (disposed) return { isRecord: false, previousBest: bestScore };
        const previousEntries = Array.isArray(scores[songKey]) ? scores[songKey] : [];
        const previousBest = previousEntries.length ? Math.max(...previousEntries.map((entry) => Number(entry.score) || 0)) : null;
        const isRecord = previousBest === null || result.score > previousBest;
        const next = [...previousEntries, {
            score: result.score,
            grade: result.grade,
            maxCombo: result.maxCombo || 0,
            at: Date.now(),
        }].sort((a, b) => Number(b.score) - Number(a.score) || Number(b.at) - Number(a.at)).slice(0, MAX_HIGH_SCORES);
        scores = { ...scores, [songKey]: next };
        if (Object.keys(scores).length > MAX_SONG_HISTORY) {
            const keep = Object.entries(scores).sort((a, b) => {
                const at = (list) => Math.max(...(Array.isArray(list) ? list : []).map((entry) => Number(entry?.at) || 0), 0);
                return at(b[1]) - at(a[1]);
            }).slice(0, MAX_SONG_HISTORY);
            scores = Object.fromEntries(keep);
        }
        bestScore = bestForSong(songKey);
        persistScores();
        return { isRecord, previousBest };
    }

    function updateMicButton() {
        if (!micButton) return;
        micButton.dataset.state = mic.state;
        micButton.disabled = mic.state === 'requesting';
        micButton.setAttribute('aria-pressed', String(mic.state === 'active'));
        const compact = width < 620;
        let text;
        if (mic.state === 'active') text = compact ? '已开麦' : '麦克风已开启';
        else if (mic.state === 'requesting') text = compact ? '请求麦克风…' : '正在请求麦克风…';
        else if (mic.state === 'error') text = compact ? '重试开麦' : '重试麦克风';
        else text = compact ? '开麦 · 开始评分' : '开启麦克风';
        micLabel.textContent = text;
        micButton.setAttribute('aria-label', mic.state === 'active' ? '关闭麦克风' : text);
        micButton.title = mic.state === 'active' ? '点击关闭麦克风' : text;
    }

    function clearBursts() {
        bursts.length = 0;
    }

    function resetAttemptUI() {
        displayScore = null;
        pitchLane.length = 0;
        currentResult = null;
        presentedFinalized = false;
        resultVisible = false;
        resultEl.hidden = true;
        resultToken += 1;
        lastComboEvents = 0;
        comboPulse = 0;
        linePulse = 0;
        lastActiveLine = -2;
        lastLineResultCount = 0;
        hideLineScore();
        bestScore = bestForSong(songKey);
        ariaKey = '';
    }

    function syncSongContext(time) {
        const raw = Array.isArray(ctx?.lines) ? ctx.lines : [];
        const nextDuration = readDuration();
        const nextKey = songKeyFor(ctx?.song, raw);
        let textLength = 0;
        let firstStart = '';
        let lastStart = '';
        for (let i = 0; i < raw.length; i += 1) {
            const item = raw[i];
            if (item && finite(item.startTime)) {
                if (!firstStart) firstStart = String(item.startTime);
                lastStart = String(item.startTime);
            }
            textLength += String(item?.fullText ?? item?.text ?? '').length;
        }
        const sig = `${nextKey}|${raw.length}|${textLength}|${firstStart}|${lastStart}|${nextDuration}`;
        if (sig === songSignature) {
            linesRef = raw;
            return;
        }
        const songChanged = Boolean(songSignature) || nextKey !== songKey;
        linesRef = raw;
        songKey = nextKey;
        songSignature = sig;
        duration = nextDuration;
        normalized = normalizeLyricLines(raw, duration);
        engine.configure({ songKey, lines: raw, duration });
        if (songChanged) {
            referenceLane.length = 0;
            referenceTracker.reset();
            referenceSnapshot = referenceTracker.snapshot(time);
            nextReferenceSampleAt = 0;
            resetAttemptUI();
            setPanel(false);
            if (mic.state === 'error') {
                mic.state = 'idle';
                updateMicButton();
            }
        }
        bestScore = bestForSong(songKey);
    }

    function connectMonitor() {
        if (mic.state !== 'active' || !prefs.monitor || mic.monitorConnected) return false;
        if (!mic.monitorGain || !mic.audioCtx) return false;
        try {
            mic.monitorGain.connect(mic.audioCtx.destination);
            mic.monitorConnected = true;
            return true;
        } catch { /* the mic keeps scoring even if monitoring cannot connect */
            mic.monitorConnected = false;
            return false;
        }
    }

    function disconnectMonitor() {
        if (!mic.monitorConnected) return;
        try { mic.monitorGain?.disconnect?.(); } catch { /* ignore */ }
        mic.monitorConnected = false;
    }

    function applyMonitorRoute() {
        if (prefs.monitor) connectMonitor();
        else disconnectMonitor();
    }

    async function startMic() {
        if (staticMode || disposed || mic.state === 'active' || mic.state === 'requesting') return;
        if (!win.navigator?.mediaDevices || typeof win.navigator.mediaDevices.getUserMedia !== 'function') {
            mic.state = 'error';
            mic.lastError = 'NotSupportedError';
            updateMicButton();
            showToast('当前环境无法访问麦克风。请使用 Windows 桌面版 Folia，并检查系统麦克风权限。', 'error', 6000);
            return;
        }
        mic.state = 'requesting';
        mic.lastError = '';
        updateMicButton();
        let stream = null;
        let audioCtx = null;
        try {
            stream = await win.navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false,
                    channelCount: 1,
                },
                video: false,
            });
            if (disposed || staticMode) {
                for (const track of stream.getTracks()) track.stop();
                return;
            }
            const AudioCtor = win.AudioContext || win.webkitAudioContext;
            if (!AudioCtor) {
                const unsupported = new Error('AudioContext is unavailable');
                unsupported.name = 'NotSupportedError';
                throw unsupported;
            }
            audioCtx = new AudioCtor({ latencyHint: 'interactive' });
            const source = audioCtx.createMediaStreamSource(stream);
            const analyser = audioCtx.createAnalyser();
            const monitorGain = audioCtx.createGain();
            monitorGain.gain.value = MONITOR_GAIN;
            analyser.fftSize = 4096;
            analyser.smoothingTimeConstant = 0;
            analyser.minDecibels = -100;
            analyser.maxDecibels = -10;
            source.connect(analyser);
            source.connect(monitorGain);
            await audioCtx.resume();
            if (disposed || staticMode) {
                try { await audioCtx.close(); } catch { /* ignore */ }
                for (const track of stream.getTracks()) track.stop();
                return;
            }
            mic.stream = stream;
            mic.audioCtx = audioCtx;
            hostSampleRate = audioCtx.sampleRate;
            mic.source = source;
            mic.analyser = analyser;
            mic.monitorGain = monitorGain;
            mic.monitorConnected = false;
            mic.detector = new PitchDetector(audioCtx.sampleRate);
            mic.buffer = new Float32Array(analyser.fftSize);
            mic.lastSampleAt = 0;
            mic.state = 'active';
            mic.lastError = '';
            mic.error = '';
            const track = stream.getAudioTracks()[0];
            if (track) track.addEventListener('ended', onMicTrackEnded, { once: true });
            updateMicButton();
            if (prefs.monitor) {
                if (connectMonitor()) showToast('麦克风已开启，耳机耳返已同步打开。', 'success', 2400);
                else showToast('麦克风已开启，但耳返输出连接失败。请检查音频输出设备后重试。', 'error', 4500);
            } else {
                showToast('麦克风已开启，跟着金色歌词唱起来吧！', 'success', 2200);
            }
        } catch (error) {
            if (stream) for (const track of stream.getTracks()) track.stop();
            if (audioCtx) {
                try { await audioCtx.close(); } catch { /* ignore */ }
            }
            mic.state = 'error';
            mic.lastError = String(error?.name || 'Error');
            mic.error = String(error?.message || error || '');
            mic.stream = null;
            mic.audioCtx = null;
            mic.source = null;
            mic.analyser = null;
            mic.monitorGain = null;
            mic.monitorConnected = false;
            mic.detector = null;
            mic.buffer = null;
            if (!disposed) {
                updateMicButton();
                showToast(errorText(error), 'error', 6500);
            }
        }
    }

    function onMicTrackEnded() {
        if (mic.state !== 'active') return;
        releaseMic();
        mic.state = 'idle';
        updateMicButton();
        showToast('麦克风连接已断开。请检查输入设备后重新开启。', 'error', 4500);
    }

    function releaseMic() {
        disconnectMonitor();
        const previous = mic;
        mic.state = 'idle';
        mic.lastError = '';
        mic.error = '';
        mic.stream = null;
        mic.audioCtx = null;
        mic.source = null;
        mic.analyser = null;
        mic.monitorGain = null;
        mic.monitorConnected = false;
        mic.detector = null;
        mic.buffer = null;
        mic.lastSampleAt = 0;
        if (previous.stream) {
            for (const track of previous.stream.getTracks()) {
                try { track.removeEventListener('ended', onMicTrackEnded); } catch { /* ignore */ }
                try { track.stop(); } catch { /* ignore */ }
            }
        }
        try { previous.source?.disconnect?.(); } catch { /* ignore */ }
        try { previous.monitorGain?.disconnect?.(); } catch { /* ignore */ }
        try { previous.audioCtx?.close?.(); } catch { /* ignore */ }
    }

    function stopMic({ announce = false } = {}) {
        if (mic.state !== 'active' && mic.state !== 'requesting') return;
        releaseMic();
        updateMicButton();
        if (announce) showToast('麦克风已关闭，歌词仍可继续欣赏。', 'info', 2000);
    }

    function onVisibilityChange() {
        if (disposed || doc.hidden || mic.state !== 'active') return;
        try {
            const state = mic.audioCtx?.state;
            if (state === 'suspended' || state === 'interrupted') Promise.resolve(mic.audioCtx.resume()).catch(() => {});
        } catch { /* ignore */ }
    }

    function sendComboBursts(count, layout) {
        const x = layout.hudX + layout.hudW - (layout.wide ? 35 : 25);
        const y = layout.hudY + (layout.wide ? 64 : 55);
        const add = Math.min(12, 4 + count * 2);
        for (let i = 0; i < add && bursts.length < 90; i += 1) {
            const angle = -Math.PI * (0.15 + random() * 0.7);
            const speed = 55 + random() * 150;
            bursts.push({
                x, y,
                vx: Math.cos(angle) * speed * (random() < 0.5 ? -1 : 1) * 0.75,
                vy: Math.sin(angle) * speed,
                gravity: 130,
                life: 0,
                maxLife: 0.55 + random() * 0.55,
                size: 2.5 + random() * 4.2,
                rot: random() * TAU,
                vr: (random() - 0.5) * 4,
                color: random() < 0.48 ? '#ffd36e' : random() < 0.75 ? '#67f5e8' : '#ff7fa1',
                kind: i % 4 === 0 ? 'heart' : 'star',
            });
        }
    }

    function sendLineBursts(layout) {
        const count = layout.wide ? 12 : 7;
        for (let i = 0; i < count && bursts.length < 90; i += 1) {
            const x = layout.margin + (layout.w - layout.margin * 2) * random();
            const y = layout.lyricY - layout.baseFont * (0.2 + random() * 0.45);
            bursts.push({
                x, y,
                vx: (random() - 0.5) * 70,
                vy: -30 - random() * 85,
                gravity: 70,
                life: 0,
                maxLife: 0.6 + random() * 0.55,
                size: 2 + random() * 3.6,
                rot: random() * TAU,
                vr: (random() - 0.5) * 3,
                color: i % 3 === 0 ? '#67f5e8' : i % 3 === 1 ? '#ffd36e' : '#ff7fa1',
                kind: i % 3 === 0 ? 'heart' : 'star',
            });
        }
    }

    function updateBursts(dt) {
        for (let i = bursts.length - 1; i >= 0; i -= 1) {
            const p = bursts[i];
            p.life += dt;
            if (p.life >= p.maxLife) {
                bursts.splice(i, 1);
                continue;
            }
            p.vy += p.gravity * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.rot += p.vr * dt;
        }
    }

    function drawBursts(c) {
        c.save();
        c.globalCompositeOperation = 'lighter';
        for (const p of bursts) {
            const alpha = clamp(1 - p.life / p.maxLife, 0, 1) * 0.8;
            c.save();
            c.translate(p.x, p.y);
            c.rotate(p.rot);
            if (p.kind === 'heart') drawHeart(c, 0, 0, p.size, p.color, alpha);
            else drawSparkle(c, 0, 0, p.size * 1.45, p.color, alpha);
            c.restore();
        }
        c.restore();
    }

    function ensureSize() {
        const rect = root.getBoundingClientRect();
        const nextW = Math.max(240, Math.round(rect.width || container.clientWidth || width || 960));
        const nextH = Math.max(160, Math.round(rect.height || container.clientHeight || height || 540));
        const nextDpr = Math.min(2, Math.max(1, Number(win.devicePixelRatio) || 1));
        if (nextW === width && nextH === height && nextDpr === dpr && canvas.width === Math.round(width * dpr)) return false;
        width = nextW;
        height = nextH;
        dpr = nextDpr;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        updateMicButton();
        return true;
    }

    function computeLayout(w, h) {
        const wide = w >= 700 && h >= 420;
        const margin = wide ? 44 : 18;
        const reserveBottom = Math.min(96, Math.max(34, h * 0.13));
        const hudW = wide ? 242 : 158;
        const hudH = wide ? 146 : 96;
        const hudX = w - margin - hudW;
        const hudY = staticMode ? 18 : wide ? 20 : 64;
        const laneH = wide ? 80 : 58;
        const laneY = h - reserveBottom - laneH;
        const baseFont = wide
            ? clamp(Math.min(w * 0.068, h * 0.11), 34, 78)
            : clamp(Math.min(w * 0.072, h * 0.105), 25, 48);
        const lyricY = h * (wide ? 0.455 : 0.44);
        return {
            w, h, wide, margin, reserveBottom, hudW, hudH, hudX, hudY, laneH, laneY, baseFont, lyricY,
            maxLyricWidth: w - margin * 2 - (wide ? 24 : 0),
        };
    }

    function drawBackground(c, sec, time, m, playing, audio) {
        const { w, h } = m;
        const neon = prefs.neon;
        const synth = 0.45 + 0.3 * Math.sin(sec * 1.35) + 0.12 * Math.sin(sec * 2.7);
        const power = staticMode || !playing ? clamp(synth, 0.18, 0.9) : clamp(audio.power * 0.9 + 0.18, 0.12, 1);
        c.save();
        c.globalCompositeOperation = 'source-over';
        const bg = c.createLinearGradient(0, 0, w * 0.25, h);
        bg.addColorStop(0, '#050612');
        bg.addColorStop(0.48, '#0d1534');
        bg.addColorStop(0.8, '#081c2d');
        bg.addColorStop(1, '#050813');
        c.fillStyle = bg;
        c.fillRect(0, 0, w, h);

        const glowA = c.createRadialGradient(w * 0.13, h * 0.12, 0, w * 0.13, h * 0.12, Math.max(w, h) * 0.62);
        glowA.addColorStop(0, `rgba(255,169,77,${neon ? 0.18 + power * 0.13 : 0.07})`);
        glowA.addColorStop(0.42, 'rgba(255,123,79,0.055)');
        glowA.addColorStop(1, 'rgba(255,123,79,0)');
        c.fillStyle = glowA;
        c.fillRect(0, 0, w, h);

        const glowB = c.createRadialGradient(w * 0.86, h * 0.28, 0, w * 0.86, h * 0.28, Math.max(w, h) * 0.58);
        glowB.addColorStop(0, `rgba(61,222,219,${neon ? 0.16 + power * 0.11 : 0.07})`);
        glowB.addColorStop(0.45, 'rgba(49,129,228,0.06)');
        glowB.addColorStop(1, 'rgba(49,129,228,0)');
        c.fillStyle = glowB;
        c.fillRect(0, 0, w, h);

        const glowC = c.createRadialGradient(w * 0.52, h * 1.06, 0, w * 0.52, h * 1.06, Math.max(w, h) * 0.64);
        glowC.addColorStop(0, `rgba(255,96,157,${neon ? 0.17 : 0.05})`);
        glowC.addColorStop(0.5, 'rgba(115,83,255,0.045)');
        glowC.addColorStop(1, 'rgba(115,83,255,0)');
        c.fillStyle = glowC;
        c.fillRect(0, 0, w, h);

        // Soft moving stage beams.
        if (neon) {
            c.save();
            c.globalCompositeOperation = 'lighter';
            const beams = [
                { anchor: 0.16, base: 0.24, half: 0.14, rgb: '255,182,84', speed: 0.52, phase: 0.2 },
                { anchor: 0.52, base: 0.55, half: 0.18, rgb: '77,236,221', speed: 0.42, phase: 1.8 },
                { anchor: 0.84, base: 0.77, half: 0.13, rgb: '255,92,157', speed: 0.63, phase: 3.6 },
            ];
            for (const beam of beams) {
                const sway = Math.sin(sec * beam.speed + beam.phase) * w * 0.085;
                const bx = w * beam.base + sway;
                const half = w * beam.half * (0.94 + 0.08 * Math.sin(sec * 0.7 + beam.phase));
                const ax = w * beam.anchor + Math.sin(sec * 0.3 + beam.phase) * w * 0.025;
                const grad = c.createLinearGradient(ax, -h * 0.12, bx, h * 0.92);
                grad.addColorStop(0, `rgba(${beam.rgb},${0.08 + power * 0.12})`);
                grad.addColorStop(0.5, `rgba(${beam.rgb},${0.035 + power * 0.055})`);
                grad.addColorStop(1, `rgba(${beam.rgb},0)`);
                c.fillStyle = grad;
                c.beginPath();
                c.moveTo(ax - w * 0.015, -h * 0.12);
                c.lineTo(ax + w * 0.025, -h * 0.12);
                c.lineTo(bx + half, h * 0.94);
                c.lineTo(bx - half, h * 0.94);
                c.closePath();
                c.fill();
            }
            c.restore();
        }

        // Floating bokeh / stardust.
        c.save();
        c.globalCompositeOperation = 'lighter';
        for (const star of stars) {
            const sx = star.x * w + Math.sin(sec * star.speed * 0.35 + star.phase) * star.drift;
            const sy = star.y * h + Math.cos(sec * star.speed * 0.27 + star.phase) * star.drift * 0.7;
            const alpha = 0.12 + 0.17 * (0.5 + 0.5 * Math.sin(sec * star.speed + star.phase));
            const color = star.hue === 0 ? '255,211,110' : star.hue === 1 ? '103,245,232' : star.hue === 2 ? '255,127,161' : '191,209,255';
            const rad = c.createRadialGradient(sx, sy, 0, sx, sy, star.r * 4.2);
            rad.addColorStop(0, `rgba(${color},${alpha * 1.85})`);
            rad.addColorStop(0.36, `rgba(${color},${alpha * 0.62})`);
            rad.addColorStop(1, `rgba(${color},0)`);
            c.fillStyle = rad;
            c.beginPath();
            c.arc(sx, sy, star.r * 4.2, 0, TAU);
            c.fill();
            c.fillStyle = `rgba(255,255,255,${alpha * 0.9})`;
            c.beginPath();
            c.arc(sx, sy, Math.min(1.35, star.r * 0.55), 0, TAU);
            c.fill();
        }
        c.restore();

        // Equalizer silhouette along the bottom, mostly behind the native player bar.
        const bars = m.wide ? 42 : 28;
        const step = w / bars;
        const spectrum = audio.spectrum;
        c.save();
        c.globalCompositeOperation = 'lighter';
        for (let i = 0; i < bars; i += 1) {
            let raw = 0;
            if (spectrum && spectrum.length > 0) {
                const pos = Math.min(spectrum.length - 1, Math.floor((i / bars) * spectrum.length));
                raw = Number(spectrum[pos]) || 0;
                if (raw > 1.5) raw /= 255;
            }
            if (!spectrum || !playing) {
                raw = 0.2 + 0.2 * (0.5 + 0.5 * Math.sin(sec * (1.1 + (i % 7) * 0.16) + i * 0.62));
            }
            const envelope = 0.45 + 0.55 * Math.pow(Math.sin((i + 0.5) / bars * Math.PI), 1.4);
            const barH = (6 + Math.pow(clamp(raw), 1.15) * 72 * envelope) * (m.wide ? 1 : 0.66);
            const grad = c.createLinearGradient(0, h - 10 - barH, 0, h);
            grad.addColorStop(0, `rgba(255,208,105,${neon ? 0.24 : 0.09})`);
            grad.addColorStop(0.46, `rgba(255,122,146,${neon ? 0.14 : 0.055})`);
            grad.addColorStop(1, 'rgba(91,238,225,0.025)');
            c.fillStyle = grad;
            c.fillRect(i * step + step * 0.28, h - 8 - barH, step * 0.44, barH);
        }
        c.restore();

        // Stage floor glow and vignette.
        const floor = c.createLinearGradient(0, h * 0.78, 0, h);
        floor.addColorStop(0, 'rgba(0,0,0,0)');
        floor.addColorStop(1, 'rgba(0,0,0,.34)');
        c.fillStyle = floor;
        c.fillRect(0, h * 0.78, w, h * 0.22);
        const vignette = c.createRadialGradient(w / 2, h * 0.46, Math.min(w, h) * 0.24, w / 2, h * 0.5, Math.max(w, h) * 0.76);
        vignette.addColorStop(0, 'rgba(0,0,0,0)');
        vignette.addColorStop(0.7, 'rgba(0,0,0,.16)');
        vignette.addColorStop(1, 'rgba(0,0,0,.6)');
        c.fillStyle = vignette;
        c.fillRect(0, 0, w, h);
        c.restore();
    }

    function drawSongHeader(c, m) {
        const { w, wide, margin, hudX, margin: left } = m;
        const song = ctx?.song ?? {};
        const title = String(song.title ?? '').trim() || '未命名歌曲';
        const artist = String(song.artist ?? '').trim() || (wide ? '点击“开麦”开始演唱评分' : 'KTV 演唱评分');
        if (wide) {
            c.save();
            c.textAlign = 'left';
            c.textBaseline = 'middle';
            const badge = c.createLinearGradient(left, 22, left + 52, 44);
            badge.addColorStop(0, '#ffe38c');
            badge.addColorStop(1, '#ff9b5e');
            c.fillStyle = badge;
            pathRoundRect(c, left, 22, 50, 22, 6);
            c.fill();
            c.fillStyle = '#2a1603';
            c.font = `800 11px ${NUM_FONT}`;
            c.fillText('KTV', left + 10, 34);
            c.fillStyle = 'rgba(255,240,200,.85)';
            c.font = `600 12px ${FONT}`;
            c.fillText('K 歌评分', left + 61, 34);
            c.fillStyle = '#f7f9ff';
            c.font = `700 24px ${FONT}`;
            c.fillText(truncateText(c, title, Math.max(120, hudX - left - 190)), left, 72);
            c.fillStyle = 'rgba(225,234,255,.58)';
            c.font = `500 12.5px ${FONT}`;
            c.fillText(truncateText(c, artist, Math.max(120, hudX - left - 190)), left, 96);
            c.strokeStyle = 'rgba(255,255,255,.1)';
            c.lineWidth = 1;
            c.beginPath();
            c.moveTo(left + 1, 111);
            c.lineTo(left + 96, 111);
            c.stroke();
            c.restore();
        } else {
            c.save();
            c.textAlign = 'left';
            c.textBaseline = 'middle';
            const maxW = Math.max(80, hudX - left - 12);
            c.fillStyle = 'rgba(255,240,200,.82)';
            c.font = `700 10px ${NUM_FONT}`;
            c.fillText('KTV · 评分', left, 64);
            c.fillStyle = '#f7f9ff';
            c.font = `700 14px ${FONT}`;
            c.fillText(truncateText(c, title, maxW), left, 82);
            c.fillStyle = 'rgba(225,234,255,.55)';
            c.font = `500 10.5px ${FONT}`;
            c.fillText(truncateText(c, artist, maxW), left, 98);
            c.restore();
        }
    }

    function drawMetricBar(c, x, y, width, value, color) {
        c.fillStyle = 'rgba(255,255,255,.11)';
        pathRoundRect(c, x, y, width, 4, 2);
        c.fill();
        const p = clamp(value / 100, 0, 1);
        if (p > 0.002) {
            const grad = c.createLinearGradient(x, 0, x + width, 0);
            grad.addColorStop(0, '#65f3e5');
            grad.addColorStop(0.58, '#ffce68');
            grad.addColorStop(1, '#ff8594');
            c.fillStyle = grad;
            pathRoundRect(c, x, y, width * p, 4, 2);
            c.fill();
        }
    }

    function drawHud(c, m, snap, playing, audio) {
        const { hudX, hudY, hudW, hudH, wide } = m;
        const radius = wide ? 18 : 14;
        c.save();
        c.shadowColor = 'rgba(0,0,0,.38)';
        c.shadowBlur = 24;
        c.shadowOffsetY = 8;
        c.fillStyle = 'rgba(7,12,30,.67)';
        pathRoundRect(c, hudX, hudY, hudW, hudH, radius);
        c.fill();
        c.restore();
        c.save();
        const border = c.createLinearGradient(hudX, hudY, hudX + hudW, hudY + hudH);
        border.addColorStop(0, 'rgba(255,221,146,.55)');
        border.addColorStop(0.48, 'rgba(255,255,255,.12)');
        border.addColorStop(1, 'rgba(103,245,232,.38)');
        c.strokeStyle = border;
        c.lineWidth = 1;
        pathRoundRect(c, hudX + 0.5, hudY + 0.5, hudW - 1, hudH - 1, radius - 0.5);
        c.stroke();
        c.fillStyle = 'rgba(255,255,255,.055)';
        pathRoundRect(c, hudX + 1, hudY + 1, hudW - 2, 1, 1);
        c.fill();

        const active = mic.state === 'active' && playing && !snap.finalized;
        const labelX = hudX + 16;
        const labelY = hudY + 23;
        c.textBaseline = 'middle';
        if (active) {
            const pulse = 0.55 + 0.45 * Math.abs(Math.sin(noisePhase * 4.2));
            c.fillStyle = `rgba(255,104,128,${0.6 + pulse * 0.4})`;
            c.beginPath();
            c.arc(labelX + 3, labelY, 3.2, 0, TAU);
            c.fill();
            c.fillStyle = 'rgba(255,255,255,.62)';
            c.font = `600 ${wide ? 11.5 : 10}px ${FONT}`;
            c.fillText('LIVE · 本曲评分', labelX + 12, labelY);
        } else {
            c.fillStyle = 'rgba(255,255,255,.62)';
            c.font = `600 ${wide ? 11.5 : 10}px ${FONT}`;
            c.fillText(snap.finalized ? '本曲评分 · 已完成' : '本曲评分', labelX, labelY);
        }
        if (bestScore !== null) {
            c.textAlign = 'right';
            c.fillStyle = 'rgba(255,224,157,.73)';
            c.font = `600 ${wide ? 10.5 : 9.5}px ${NUM_FONT}`;
            c.fillText(`最高 ${round1(bestScore).toFixed(1)}`, hudX + hudW - 14, labelY);
            c.textAlign = 'left';
        }

        const value = snap.finalized ? snap.score : displayScore;
        const grade = finite(value) ? gradeFor(value) : '--';
        const scoreText = formatScore(value);
        const scoreFont = wide ? 52 : 34;
        const scoreX = hudX + 16;
        const scoreY = hudY + (wide ? 81 : 63);
        c.save();
        c.textBaseline = 'alphabetic';
        c.textAlign = 'left';
        c.font = `700 ${scoreFont}px ${NUM_FONT}`;
        const scoreGradient = c.createLinearGradient(scoreX, scoreY - scoreFont * 0.82, scoreX + (wide ? 140 : 100), scoreY + 4);
        scoreGradient.addColorStop(0, '#fff4be');
        scoreGradient.addColorStop(0.52, '#ffc65e');
        scoreGradient.addColorStop(1, '#ff8b78');
        c.fillStyle = scoreGradient;
        c.shadowColor = 'rgba(255,178,85,.28)';
        c.shadowBlur = wide ? 16 : 10;
        c.fillText(scoreText, scoreX, scoreY);
        c.restore();

        // Grade ring / badge.
        const cx = hudX + hudW - (wide ? 38 : 27);
        const cy = hudY + (wide ? 65 : 54);
        const ringR = wide ? 26 : 19;
        c.save();
        c.lineWidth = wide ? 3.5 : 2.8;
        c.strokeStyle = 'rgba(255,255,255,.12)';
        c.beginPath();
        c.arc(cx, cy, ringR, 0, TAU);
        c.stroke();
        const p = clamp((finite(value) ? value : 0) / 100, 0, 1);
        if (p > 0.004) {
            const ring = c.createLinearGradient(cx - ringR, cy - ringR, cx + ringR, cy + ringR);
            ring.addColorStop(0, '#fff0a6');
            ring.addColorStop(0.5, '#ffbb63');
            ring.addColorStop(1, '#ff778f');
            c.strokeStyle = ring;
            c.lineCap = 'round';
            c.beginPath();
            c.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + TAU * p);
            c.stroke();
        }
        const look = GRADE_LOOK[grade] ?? GRADE_LOOK['--'];
        const badgeGrad = c.createLinearGradient(cx - ringR, cy - ringR, cx + ringR, cy + ringR);
        badgeGrad.addColorStop(0, look.a);
        badgeGrad.addColorStop(1, look.b);
        c.fillStyle = badgeGrad;
        c.beginPath();
        c.arc(cx, cy, ringR - (wide ? 5 : 4), 0, TAU);
        c.fill();
        c.fillStyle = look.ink;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = `800 ${grade.length >= 3 ? (wide ? 15 : 11) : wide ? 21 : 15}px ${NUM_FONT}`;
        c.fillText(grade, cx, cy + 0.5);
        c.restore();

        if (wide) {
            const metrics = snap.breakdown ?? { pitch: 0, rhythm: 0, breath: 0 };
            const rows = [
                ['音准', metrics.pitch],
                ['节奏', metrics.rhythm],
                ['气息', metrics.breath],
            ];
            for (let i = 0; i < rows.length; i += 1) {
                const rowY = hudY + 98 + i * 15;
                c.fillStyle = 'rgba(231,238,255,.62)';
                c.font = `500 10px ${FONT}`;
                c.textAlign = 'left';
                c.textBaseline = 'middle';
                c.fillText(rows[i][0], hudX + 16, rowY);
                drawMetricBar(c, hudX + 50, rowY - 2, 122, rows[i][1], i);
                c.fillStyle = 'rgba(255,240,197,.78)';
                c.font = `600 10px ${NUM_FONT}`;
                c.textAlign = 'right';
                c.fillText(String(Math.round(rows[i][1] ?? 0)), hudX + hudW - 15, rowY);
            }
        }
        c.restore();

        // Combo pill floats just below the HUD so it never covers the score itself.
        if (!snap.finalized && snap.combo >= 2) {
            const text = `连击 ×${snap.combo}`;
            c.save();
            c.font = `700 ${wide ? 12 : 10.5}px ${NUM_FONT}`;
            const tw = c.measureText(text).width;
            const pillW = tw + (wide ? 32 : 24);
            const pillH = wide ? 26 : 22;
            let px = hudX + hudW - pillW;
            let py = hudY + hudH + 8;
            if (m.h < 360) py = hudY + hudH - pillH - 6;
            const scale = 1 + comboPulse * 0.08;
            c.translate(px + pillW / 2, py + pillH / 2);
            c.scale(scale, scale);
            c.fillStyle = 'rgba(67,16,36,.76)';
            pathRoundRect(c, -pillW / 2, -pillH / 2, pillW, pillH, pillH / 2);
            c.fill();
            c.strokeStyle = `rgba(255,190,105,${0.45 + comboPulse * 0.35})`;
            c.lineWidth = 1;
            pathRoundRect(c, -pillW / 2 + 0.5, -pillH / 2 + 0.5, pillW - 1, pillH - 1, pillH / 2);
            c.stroke();
            c.fillStyle = '#ffe0a0';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(text, 0, 0.5);
            c.restore();
        }
    }

    function buildLyricLayout(rawLine, line, baseFont, maxWidth) {
        const text = String(rawLine?.fullText ?? rawLine?.text ?? line.text ?? '').replace(/\r/g, '');
        const lineStart = line.start;
        const lineEnd = line.end;
        const words = Array.isArray(rawLine?.words) ? rawLine.words : [];
        let tokens = [];
        if (words.length > 0) {
            for (const word of words) {
                const wordText = String(word?.text ?? '');
                if (!wordText) continue;
                const parts = Array.from(wordText);
                const ws = finite(word.startTime) ? clamp(word.startTime, lineStart, lineEnd) : lineStart;
                let we = finite(word.endTime) ? word.endTime : ws + 0.35;
                we = Math.min(lineEnd, Math.max(ws + 0.02, we));
                if (we <= ws) we = Math.min(lineEnd, ws + 0.08);
                for (let k = 0; k < parts.length; k += 1) {
                    tokens.push({
                        ch: parts[k],
                        start: ws + (we - ws) * (k / parts.length),
                        end: ws + (we - ws) * ((k + 1) / parts.length),
                    });
                }
            }
            const compactTokens = tokens.map((token) => token.ch).join('').replace(/\s+/g, '');
            if (compactTokens !== text.replace(/\s+/g, '')) tokens = [];
        }
        if (tokens.length === 0) {
            const chars = Array.from(text);
            const span = Math.max(0.2, lineEnd - lineStart);
            tokens = chars.map((ch, i) => ({
                ch,
                start: lineStart + span * (i / Math.max(1, chars.length)),
                end: lineStart + span * ((i + 1) / Math.max(1, chars.length)),
            }));
        }

        const buildRows = (size) => {
            c2d.font = `700 ${size}px ${FONT}`;
            const rows = [];
            let current = { tokens: [], width: 0 };
            let x = 0;
            const advance = size * 0.018;
            for (const token of tokens) {
                if (token.ch === '\n') {
                    if (current.tokens.length) rows.push(current);
                    current = { tokens: [], width: 0 };
                    x = 0;
                    continue;
                }
                const glyphWidth = c2d.measureText(token.ch).width;
                const extra = token.ch.trim() ? advance : 0;
                if (current.tokens.length > 0 && x + glyphWidth > maxWidth) {
                    rows.push(current);
                    current = { tokens: [], width: 0 };
                    x = 0;
                }
                current.tokens.push({
                    ch: token.ch,
                    start: token.start,
                    end: token.end,
                    x0: x,
                    x1: x + glyphWidth,
                    advance: glyphWidth + extra,
                });
                x += glyphWidth + extra;
                current.width = Math.max(current.width, x);
            }
            if (current.tokens.length) rows.push(current);
            return { rows, width: current.width };
        };

        let size = baseFont;
        let built = buildRows(size);
        let guard = 0;
        const minFont = Math.max(17, baseFont * 0.62);
        while (built.rows.length > 2 && size > minFont && guard < 16) {
            size *= 0.9;
            built = buildRows(size);
            guard += 1;
        }
        if (built.rows.length > 2) {
            built.rows.length = 2;
            c2d.font = `700 ${size}px ${FONT}`;
            const row = built.rows[1];
            let w = row.tokens.reduce((sum, token) => sum + token.advance, 0);
            const ellipsis = c2d.measureText('…').width;
            while (row.tokens.length > 1 && w + ellipsis > maxWidth) {
                w -= row.tokens.pop().advance;
            }
            const last = row.tokens.at(-1);
            row.tokens.push({
                ch: '…',
                start: last?.start ?? lineStart,
                end: last?.end ?? lineEnd,
                x0: row.tokens.reduce((sum, token) => sum + token.advance, 0),
                x1: row.tokens.reduce((sum, token) => sum + token.advance, 0) + ellipsis,
                advance: ellipsis,
            });
            row.width = row.tokens.reduce((sum, token) => sum + token.advance, 0);
        }
        return { size, rows: built.rows, lineHeight: size * 1.24 };
    }

    function drawKaraokeLine(rawLine, line, time, m, options = {}) {
        const { progressive = true, baseAlpha = 0.34, centerY = m.lyricY } = options;
        const layout = buildLyricLayout(rawLine, line, m.baseFont, m.maxLyricWidth);
        const rowCount = layout.rows.length;
        const rowHeight = layout.lineHeight;
        const top = centerY - (rowCount * rowHeight) / 2;
        let currentToken = null;
        let currentRowY = centerY;
        c2d.save();
        c2d.textAlign = 'left';
        c2d.textBaseline = 'middle';
        for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
            const row = layout.rows[rowIndex];
            const rowY = top + rowHeight * (rowIndex + 0.5);
            const startX = (m.w - row.width) / 2;
            c2d.font = `700 ${layout.size}px ${FONT}`;
            c2d.fillStyle = `rgba(255,255,255,${baseAlpha})`;
            for (const token of row.tokens) {
                if (token.ch.trim()) c2d.fillText(token.ch, startX + token.x0, rowY);
            }
            if (!progressive) continue;
            const rowGrad = c2d.createLinearGradient(startX, 0, startX + Math.max(1, row.width), 0);
            rowGrad.addColorStop(0, '#fff0a8');
            rowGrad.addColorStop(0.48, '#ffc261');
            rowGrad.addColorStop(1, '#ff8794');
            for (const token of row.tokens) {
                if (!token.ch.trim()) continue;
                const progress = clamp((time - token.start) / Math.max(0.06, token.end - token.start), 0, 1);
                if (progress <= 0.001) continue;
                c2d.save();
                c2d.beginPath();
                c2d.rect(startX + token.x0 - 1, rowY - layout.size * 0.72, (token.x1 - token.x0) * progress + 1.5, layout.size * 1.44);
                c2d.clip();
                c2d.fillStyle = rowGrad;
                c2d.shadowColor = 'rgba(255,181,86,.43)';
                c2d.shadowBlur = m.wide ? 15 : 8;
                c2d.fillText(token.ch, startX + token.x0, rowY);
                c2d.restore();
                if (progress > 0 && progress < 1) {
                    currentToken = { x: startX + token.x0 + (token.x1 - token.x0) * progress, y: rowY - layout.size * 0.72, size: layout.size };
                    currentRowY = rowY;
                }
            }
        }
        if (currentToken) {
            drawSparkle(c2d, currentToken.x, currentToken.y, Math.max(4, currentToken.size * 0.105), '#fff1c4', 0.7 + 0.3 * Math.abs(Math.sin(noisePhase * 6)));
        }
        c2d.restore();
        return { top, bottom: top + rowCount * rowHeight, size: layout.size, rows: rowCount, centerY: top + rowCount * rowHeight / 2 };
    }

    function drawPlainCentered(text, centerY, m, options = {}) {
        const { size = 17, weight = 500, alpha = 0.7, maxWidth = m.maxLyricWidth, maxLines = 2, color = '255,255,255' } = options;
        const wrapped = wrapPlainRows(c2d, text, size, weight, maxWidth, maxLines);
        if (wrapped.rows.length === 0) return { bottom: centerY };
        c2d.save();
        c2d.font = `${weight} ${wrapped.font}px ${FONT}`;
        c2d.textAlign = 'center';
        c2d.textBaseline = 'middle';
        c2d.fillStyle = `rgba(${color},${alpha})`;
        const top = centerY - (wrapped.rows.length * wrapped.lineHeight) / 2;
        for (let i = 0; i < wrapped.rows.length; i += 1) {
            c2d.fillText(wrapped.rows[i], m.w / 2, top + wrapped.lineHeight * (i + 0.5));
        }
        c2d.restore();
        return { bottom: top + wrapped.rows.length * wrapped.lineHeight, font: wrapped.font };
    }

    function drawCue(text, centerY, m) {
        c2d.save();
        c2d.font = `600 ${m.wide ? 12 : 10.5}px ${FONT}`;
        c2d.textAlign = 'center';
        c2d.textBaseline = 'middle';
        const tw = c2d.measureText(text).width;
        const pillW = tw + (m.wide ? 30 : 24);
        const pillH = m.wide ? 25 : 21;
        const x = m.w / 2 - pillW / 2;
        const y = centerY - pillH / 2;
        c2d.fillStyle = 'rgba(255,200,104,.12)';
        pathRoundRect(c2d, x, y, pillW, pillH, pillH / 2);
        c2d.fill();
        c2d.strokeStyle = 'rgba(255,211,126,.38)';
        c2d.lineWidth = 1;
        pathRoundRect(c2d, x + 0.5, y + 0.5, pillW - 1, pillH - 1, pillH / 2);
        c2d.stroke();
        c2d.fillStyle = 'rgba(255,229,170,.9)';
        c2d.fillText(text, m.w / 2, centerY + 0.5);
        c2d.restore();
    }

    function drawLyrics(c, time, m, snap) {
        const rawLines = Array.isArray(ctx?.lines) ? ctx.lines : [];
        if (normalized.length === 0 || rawLines.length === 0) {
            const song = ctx?.song ?? {};
            const title = String(song.title ?? '').trim();
            c.save();
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillStyle = 'rgba(255,214,125,.72)';
            c.font = `600 ${m.wide ? 14 : 11}px ${FONT}`;
            c.fillText('♪  KTV 演唱模式  ♪', m.w / 2, m.lyricY - (m.wide ? 58 : 44));
            c.fillStyle = 'rgba(255,255,255,.92)';
            c.font = `700 ${m.wide ? 32 : 23}px ${FONT}`;
            c.fillText(truncateText(c, title || '这首歌暂无时间轴歌词', m.maxLyricWidth), m.w / 2, m.lyricY);
            c.fillStyle = 'rgba(224,234,255,.56)';
            c.font = `500 ${m.wide ? 14 : 11.5}px ${FONT}`;
            const hint = title ? '暂无时间轴歌词 · 换一首带时间轴歌词的歌曲即可开始评分' : '换一首带时间轴歌词的歌曲即可开始评分';
            wrapPlainRows(c, hint, m.wide ? 14 : 11.5, 500, m.maxLyricWidth, 2).rows.forEach((row, index, rows) => {
                c.fillText(row, m.w / 2, m.lyricY + (m.wide ? 48 : 36) + index * (m.wide ? 22 : 17) - (rows.length - 1) * (m.wide ? 11 : 8.5));
            });
            c.restore();
            return;
        }

        const index = findLineIndex(normalized, time);
        if (index >= 0) {
            const line = normalized[index];
            const raw = rawLines[line.sourceIndex] ?? { fullText: line.text };
            const drawn = drawKaraokeLine(raw, line, time, m, { progressive: true, baseAlpha: 0.34, centerY: m.lyricY });
            let cursorY = drawn.bottom + (m.wide ? 20 : 13);
            const translation = readTranslation(raw);
            if (prefs.showTranslation && translation) {
                const transSize = m.wide ? 17 : 12.5;
                const tx = drawPlainCentered(translation, cursorY + transSize * 0.7, m, { size: transSize, weight: 500, alpha: 0.66, maxLines: 2 });
                cursorY = tx.bottom + (m.wide ? 12 : 7);
            }
            const next = normalized[index + 1];
            if (next) {
                const nextRaw = rawLines[next.sourceIndex] ?? { fullText: next.text };
                const nextSize = m.wide ? 15 : 11.5;
                const promptY = cursorY + nextSize * 0.9;
                if (promptY + nextSize < m.laneY - 14) {
                    c.save();
                    c.font = `600 ${m.wide ? 10.5 : 9}px ${FONT}`;
                    c.textAlign = 'center';
                    c.textBaseline = 'middle';
                    c.fillStyle = 'rgba(255,211,126,.64)';
                    c.fillText('—  下一句  —', m.w / 2, promptY);
                    c.restore();
                    drawPlainCentered(String(nextRaw.fullText ?? next.text ?? ''), promptY + nextSize * 1.45, m, {
                        size: nextSize, weight: 500, alpha: 0.42, maxLines: 1,
                    });
                }
            }
            return;
        }

        const upcoming = normalized.findIndex((line) => line.start > time);
        if (upcoming >= 0) {
            const line = normalized[upcoming];
            const raw = rawLines[line.sourceIndex] ?? { fullText: line.text };
            const countdown = Math.ceil(Math.max(0, line.start - time));
            const hasStarted = time > normalized[0].start + 0.3;
            const cue = hasStarted ? (countdown <= 4 ? `间奏 · ${countdown}s 后接唱` : '间奏 · 下一句') : (countdown <= 5 ? `准备开唱 · ${countdown}s` : '准备开唱');
            drawCue(cue, m.lyricY - (m.wide ? 76 : 52), m);
            const drawn = drawKaraokeLine(raw, line, time, m, { progressive: false, baseAlpha: 0.59, centerY: m.lyricY });
            if (prefs.showTranslation) {
                const translation = readTranslation(raw);
                if (translation) drawPlainCentered(translation, drawn.bottom + (m.wide ? 24 : 16), m, { size: m.wide ? 16 : 12, weight: 500, alpha: 0.48, maxLines: 2 });
            }
            return;
        }

        // Past the last lyric while the instrumental outro plays out.
        const last = normalized[normalized.length - 1];
        const raw = rawLines[last.sourceIndex] ?? { fullText: last.text };
        drawCue('尾奏', m.lyricY - (m.wide ? 76 : 52), m);
        drawKaraokeLine(raw, last, time, m, { progressive: true, baseAlpha: 0.34, centerY: m.lyricY });
        if (snap.finalized) {
            // The DOM result card supplies the final score; keep this layer quiet underneath.
        }
    }

    function drawPitchLane(c, time, m, snap, playing) {
        if (!prefs.showPitch) return;
        const { margin, laneY, laneH, w, wide } = m;
        const x = margin;
        const y = laneY;
        const ww = w - margin * 2;
        const active = mic.state === 'active' || staticMode;
        const nowT = finite(time) ? time : lastTime;
        const windowSec = 8;

        c.save();
        const laneFill = c.createLinearGradient(0, y, 0, y + laneH);
        laneFill.addColorStop(0, 'rgba(8,13,31,.78)');
        laneFill.addColorStop(1, 'rgba(4,9,23,.6)');
        c.fillStyle = laneFill;
        pathRoundRect(c, x, y, ww, laneH, wide ? 14 : 11);
        c.fill();
        c.strokeStyle = 'rgba(255,255,255,.1)';
        c.lineWidth = 1;
        pathRoundRect(c, x + 0.5, y + 0.5, ww - 1, laneH - 1, wide ? 14 : 11);
        c.stroke();

        const left = x + (wide ? 16 : 11);
        const headerY = y + (wide ? 15 : 12);
        const drawLegend = (lx, label, color, alpha = 1) => {
            c.save();
            c.globalAlpha = alpha;
            c.fillStyle = color;
            c.beginPath();
            c.arc(lx + 3.5, headerY, wide ? 3 : 2.5, 0, TAU);
            c.fill();
            c.textAlign = 'left';
            c.textBaseline = 'middle';
            c.font = `600 ${wide ? 10.5 : 9.5}px ${FONT}`;
            c.fillStyle = 'rgba(239,244,255,.88)';
            c.fillText(label, lx + 11, headerY + 0.5);
            c.restore();
        };
        drawLegend(left, wide ? '原曲音高' : '原曲', '#ffd36e', 0.96);
        drawLegend(left + (wide ? 78 : 46), wide ? '你的音高' : '你', '#67f5e8', active ? 0.96 : 0.42);

        const referenceNow = referenceSnapshot.midi !== null && finite(referenceSnapshot.midi);
        const readout = [];
        if (referenceNow) readout.push({ text: `原曲 ${noteNameFromMidi(referenceSnapshot.midi)}`, color: 'rgba(255,224,151,.92)' });
        if (active && finite(snap.currentPitchHz)) {
            readout.push({
                text: wide ? `${snap.currentPitchHz.toFixed(0)} Hz · ±${Math.round(snap.currentPitchHz ? (snap.currentCents ?? 0) : 0)}c` : `${Math.round(snap.currentPitchHz)}Hz`,
                color: 'rgba(103,245,232,.94)',
            });
        }
        let readoutX = x + ww - (wide ? 16 : 10);
        c.font = `600 ${wide ? 10.5 : 9}px ${NUM_FONT}`;
        c.textAlign = 'right';
        c.textBaseline = 'middle';
        for (let i = readout.length - 1; i >= 0; i -= 1) {
            c.fillStyle = readout[i].color;
            c.fillText(readout[i].text, readoutX, headerY + 0.5);
            readoutX -= c.measureText(readout[i].text).width + 12;
        }

        const plotX = x + (wide ? 16 : 10);
        const plotW = ww - (wide ? 32 : 20);
        const plotTop = y + (wide ? 29 : 20);
        const plotBottom = y + laneH - (wide ? 11 : 7);
        const plotH = Math.max(10, plotBottom - plotTop);

        c.strokeStyle = 'rgba(255,255,255,.07)';
        c.lineWidth = 1;
        for (let i = 0; i < 3; i += 1) {
            const gy = plotTop + plotH * (i + 0.5) / 3;
            c.beginPath();
            c.moveTo(plotX, gy);
            c.lineTo(plotX + plotW, gy);
            c.stroke();
        }

        const visibleRef = referenceLane.filter((point) => finite(point.midi) && point.t >= nowT - windowSec - 0.25 && point.t <= nowT + 0.35);
        const visibleMic = pitchLane.filter((point) => finite(point.midi) && point.t >= nowT - windowSec - 0.25 && point.t <= nowT + 0.35);
        const smoothRef = visibleRef.map((point, index) => {
            const values = [point.midi];
            const previous = visibleRef[index - 1];
            const next = visibleRef[index + 1];
            if (previous && point.t - previous.t < 0.28) values.push(previous.midi);
            if (next && next.t - point.t < 0.28) values.push(next.midi);
            values.sort((a, b) => a - b);
            return { ...point, midi: values[values.length >> 1] };
        });
        const inWindowRef = smoothRef.filter((point) => point.t >= nowT - windowSec);
        const inWindowMic = visibleMic.filter((point) => point.t >= nowT - windowSec);

        let minMidi = 48;
        let maxMidi = 81;
        if (inWindowRef.length || inWindowMic.length) {
            let lo;
            let hi;
            if (inWindowRef.length) {
                lo = Math.min(...inWindowRef.map((point) => point.midi));
                hi = Math.max(...inWindowRef.map((point) => point.midi));
                for (const point of inWindowMic) {
                    lo = Math.min(lo, clamp(point.midi, lo - 5, hi + 5));
                    hi = Math.max(hi, clamp(point.midi, lo - 5, hi + 5));
                }
            } else {
                lo = Math.min(...inWindowMic.map((point) => point.midi));
                hi = Math.max(...inWindowMic.map((point) => point.midi));
            }
            lo -= 2.5;
            hi += 2.5;
            if (hi - lo < 14) {
                const mid = (lo + hi) / 2;
                lo = mid - 7;
                hi = mid + 7;
            }
            minMidi = clamp(lo, 34, 94);
            maxMidi = clamp(hi, minMidi + 8, 102);
        }
        const xOf = (t) => plotX + clamp(1 - (nowT - t) / windowSec, 0, 1) * plotW;
        const yOf = (midi) => plotBottom - clamp((midi - minMidi) / (maxMidi - minMidi), 0, 1) * plotH;

        if (!visibleRef.length && !visibleMic.length) {
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillStyle = 'rgba(231,238,255,.4)';
            c.font = `500 ${wide ? 10.5 : 9.5}px ${FONT}`;
            c.fillText(
                playing ? '保持播放，原曲音高会在这里实时出现' : '播放歌曲后，这里会显示原曲音高与你的音高',
                x + ww / 2,
                plotTop + plotH / 2 + 1,
            );
            c.restore();
            return;
        }

        c.save();
        c.beginPath();
        c.rect(plotX - 2, plotTop - 2, plotW + 4, plotH + 4);
        c.clip();
        c.lineCap = 'round';
        c.lineJoin = 'round';

        const drawTrace = (points, { color, glow, width, dotColor, dotGlow, minGap = 0.34 }) => {
            if (points.length < 2) return;
            let segment = [];
            const flush = () => {
                if (segment.length < 2) { segment = []; return; }
                c.strokeStyle = color;
                c.shadowColor = glow;
                c.shadowBlur = 10;
                c.lineWidth = width;
                c.beginPath();
                for (let i = 0; i < segment.length; i += 1) {
                    const px = xOf(segment[i].t);
                    const py = yOf(segment[i].midi);
                    if (i === 0) c.moveTo(px, py);
                    else c.lineTo(px, py);
                }
                c.stroke();
                segment = [];
            };
            let previousT = null;
            for (const point of points) {
                if (previousT !== null && point.t - previousT > minGap) flush();
                segment.push(point);
                previousT = point.t;
            }
            flush();
            if (dotColor) {
                c.shadowColor = dotGlow;
                c.shadowBlur = 8;
                c.fillStyle = dotColor;
                for (const point of points) {
                    const px = xOf(point.t);
                    const py = yOf(point.midi);
                    c.beginPath();
                    c.arc(px, py, wide ? 1.5 : 1.15, 0, TAU);
                    c.fill();
                }
            }
            c.shadowBlur = 0;
        };

        if (smoothRef.length >= 2) {
            const gold = c.createLinearGradient(plotX, 0, plotX + plotW, 0);
            gold.addColorStop(0, 'rgba(255,190,86,.3)');
            gold.addColorStop(0.55, 'rgba(255,206,108,.88)');
            gold.addColorStop(1, 'rgba(255,240,188,.98)');
            drawTrace(smoothRef, { color: gold, glow: 'rgba(255,178,82,.45)', width: wide ? 7 : 5.2, dotColor: null, dotGlow: gold, minGap: 0.42 });
            drawTrace(smoothRef, { color: 'rgba(255,246,214,.82)', glow: 'rgba(255,206,120,.32)', width: wide ? 1.8 : 1.4, dotColor: null, dotGlow: gold, minGap: 0.42 });
        }
        if (visibleMic.length >= 2) {
            const cyan = c.createLinearGradient(plotX, 0, plotX + plotW, 0);
            cyan.addColorStop(0, 'rgba(64,163,255,.25)');
            cyan.addColorStop(0.55, 'rgba(103,245,232,.92)');
            cyan.addColorStop(1, 'rgba(255,221,146,.98)');
            drawTrace(visibleMic, { color: cyan, glow: 'rgba(103,245,232,.55)', width: wide ? 2.5 : 2, dotColor: 'rgba(142,250,238,.72)', dotGlow: '#67f5e8', minGap: 0.32 });
        }

        // Per-line score markers live on the same time axis as the pitch guide.
        const lineResults = Array.isArray(snap.lineResults) ? snap.lineResults : [];
        for (const result of lineResults) {
            if (result.noVoice) continue;
            if (!finite(result.end) || result.end < nowT - windowSec || result.end > nowT) continue;
            const tx = xOf(result.end);
            c.save();
            c.strokeStyle = 'rgba(255,214,132,.2)';
            c.lineWidth = 1;
            c.setLineDash([3, 4]);
            c.beginPath();
            c.moveTo(tx, plotTop);
            c.lineTo(tx, plotBottom);
            c.stroke();
            c.setLineDash([]);
            const label = `${Math.round(result.score)}`;
            c.font = `700 ${wide ? 10 : 9}px ${NUM_FONT}`;
            const pillW = Math.max(wide ? 25 : 21, c.measureText(label).width + (wide ? 11 : 8));
            const pillH = wide ? 15 : 13;
            const bx = clamp(tx - pillW / 2, plotX, plotX + plotW - pillW);
            const by = plotTop - 0.5;
            c.fillStyle = 'rgba(12,18,40,.92)';
            pathRoundRect(c, bx, by, pillW, pillH, 5);
            c.fill();
            c.strokeStyle = 'rgba(255,213,128,.34)';
            c.lineWidth = 1;
            c.stroke();
            c.fillStyle = 'rgba(255,232,177,.95)';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(label, bx + pillW / 2, by + pillH / 2 + 0.5);
            c.restore();
        }

        const lastRef = [...smoothRef].reverse().find((point) => nowT - point.t <= 0.65);
        if (lastRef) {
            const px = xOf(lastRef.t);
            const py = yOf(lastRef.midi);
            c.shadowColor = '#ffc45d';
            c.shadowBlur = 15;
            c.fillStyle = '#ffe2a0';
            c.beginPath();
            c.arc(px, py, wide ? 4 : 3, 0, TAU);
            c.fill();
            c.shadowBlur = 0;
        }
        const lastMic = [...visibleMic].reverse().find((point) => active && nowT - point.t <= 0.5);
        if (lastMic) {
            const px = xOf(lastMic.t);
            const py = yOf(lastMic.midi);
            c.shadowColor = '#67f5e8';
            c.shadowBlur = 15;
            c.fillStyle = '#c4fff6';
            c.beginPath();
            c.arc(px, py, wide ? 3.6 : 2.8, 0, TAU);
            c.fill();
            c.shadowBlur = 0;
        }
        c.restore();

        if (!visibleRef.length && visibleMic.length && playing) {
            c.textAlign = 'left';
            c.textBaseline = 'middle';
            c.font = `500 ${wide ? 9.5 : 8.5}px ${FONT}`;
            c.fillStyle = 'rgba(255,224,151,.62)';
            c.fillText('原曲音高分析中…', plotX, y + laneH - 5);
        }
        c.restore();
    }

    function drawScene(timestamp, time, snap, playing, audio) {
        ensureSize();
        const m = computeLayout(width, height);
        const sec = timestamp / 1000;
        noisePhase += 0.016;
        c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
        c2d.clearRect(0, 0, width, height);
        drawBackground(c2d, sec, time, m, playing, audio);
        drawBursts(c2d);
        drawSongHeader(c2d, m);
        drawHud(c2d, m, snap, playing, audio);
        drawLyrics(c2d, time, m, snap);
        drawPitchLane(c2d, time, m, snap, playing);
        positionLineScore(m, timestamp);
    }

    function updateAria(snap, playing, now) {
        if (staticMode) return;
        let key;
        if (snap.finalized) key = `done:${snap.attempt}:${snap.score}`;
        else if (mic.state === 'active') key = `live:${snap.attempt}:${Math.round(displayScore ?? 0)}:${snap.combo}`;
        else key = `idle:${snap.attempt}:${mic.state}`;
        if (key === ariaKey || now - lastAriaAt < 900) return;
        ariaKey = key;
        lastAriaAt = now;
        if (snap.finalized) liveEl.textContent = `演唱结束，得分 ${formatScore(snap.score)} 分，评级 ${snap.grade}。`;
        else if (mic.state === 'active') liveEl.textContent = `实时评分 ${formatScore(displayScore)} 分，连击 ${snap.combo}。`;
        else if (mic.state === 'requesting') liveEl.textContent = '正在请求麦克风权限。';
        else if (mic.state === 'error') liveEl.textContent = '麦克风未能开启。';
        else liveEl.textContent = 'KTV 模式已开启，点击开启麦克风开始评分。';
    }

    function fillResultCard(result, meta = null) {
        pick('result-score').textContent = formatScore(result.score);
        pick('result-grade').textContent = result.grade;
        pick('result-comment').textContent = result.noVoice ? COMMENTS.D : (COMMENTS[result.grade] ?? COMMENTS.D);
        const breakdown = result.breakdown ?? {};
        for (const key of ['pitch', 'rhythm', 'breath']) {
            const value = Number(breakdown[key]) || 0;
            metricFields[key].bar.style.width = `${clamp(value, 0, 100)}%`;
            metricFields[key].value.textContent = `${Math.round(value)}`;
        }
        if (meta) {
            const pieces = [];
            if (result.noVoice) pieces.push('没有拾到足够的人声，请靠近麦克风再试一次');
            else if (meta.isRecord) pieces.push('新纪录！');
            else if (bestScore !== null) pieces.push(`本曲最高 ${round1(bestScore).toFixed(1)} 分`);
            if (result.maxCombo >= 2) pieces.push(`最高连击 ×${result.maxCombo}`);
            if (!result.noVoice && meta.previousBest !== null && !meta.isRecord) pieces.push(`本次 ${formatScore(result.score)} 分`);
            pick('result-meta').textContent = pieces.join(' · ') || '继续加油，下一遍会更好听';
        }
    }

    async function presentResult(result) {
        const token = ++resultToken;
        const meta = await recordResult(result);
        if (disposed || token !== resultToken) return;
        currentResult = { ...result, ...meta };
        fillResultCard(result, meta);
        resultVisible = true;
        resultEl.hidden = false;
        setPanel(false);
    }

    function sampleMic(time) {
        if (mic.state !== 'active' || !mic.analyser || !mic.detector) return engine.snapshot();
        const now = win.performance?.now?.() ?? Date.now();
        if (now - mic.lastSampleAt < 42) return engine.snapshot();
        mic.lastSampleAt = now;
        let result;
        try {
            mic.analyser.getFloatTimeDomainData(mic.buffer);
            result = mic.detector.analyze(mic.buffer);
        } catch {
            return engine.snapshot();
        }
        const reference = referenceTracker.snapshot(time);
        const frame = {
            hz: result.hz,
            rms: result.rms,
            clarity: result.clarity,
            ...(reference.midi !== null && reference.confidence >= 0.55
                ? { referenceMidi: reference.midi, referenceConfidence: reference.confidence }
                : {}),
        };
        const snapshot = engine.pushAudio(frame, time);
        const voiced = result.hz !== null && result.clarity >= 0.48 && result.rms * prefs.sensitivity >= engine.gate;
        pitchLane.push({ t: time, midi: voiced ? result.midi : null, rms: result.rms });
        while (pitchLane.length > 0 && time - pitchLane[0].t > 7.5) pitchLane.shift();
        if (pitchLane.length > 180) pitchLane.splice(0, pitchLane.length - 180);
        return snapshot;
    }

    function handleFrame(timestamp) {
        if (disposed) return;
        ensureSize();
        const now = finite(timestamp) ? timestamp : (win.performance?.now?.() ?? Date.now());
        const dt = lastFrameTs ? Math.min(0.06, Math.max(0.001, (now - lastFrameTs) / 1000)) : 0.016;
        lastFrameTs = now;
        noisePhase += dt;
        try {
            const rawTime = readTime();
            const time = finite(rawTime) ? rawTime : lastTime;
            lastTime = time;
            const playing = readPlaying();
            syncSongContext(time);
            const audio = readAudio();
            sampleReference(time, playing, audio);
            if (referenceSnapshot.midi !== null) {
                root.dataset.reference = 'active';
                root.dataset.referenceNote = noteNameFromMidi(referenceSnapshot.midi);
            } else {
                root.dataset.reference = 'idle';
                delete root.dataset.referenceNote;
            }
            if (pendingRetry) {
                const waited = (win.performance?.now?.() ?? Date.now()) - pendingRetry.since;
                if (time <= 1.5 || waited > 1500) {
                    pendingRetry = null;
                    engine.restart(time);
                    lastAttempt = engine.attempt;
                    resetAttemptUI();
                } else {
                    const frozen = engine.snapshot();
                    drawScene(now, time, frozen, playing, audio);
                    return;
                }
            }
            let snap = engine.update({ time, playing });
            if (snap.attempt !== lastAttempt) {
                lastAttempt = snap.attempt;
                resetAttemptUI();
            }
            if (playing && mic.state === 'active' && !snap.finalized) {
                snap = sampleMic(time);
                if (snap.attempt !== lastAttempt) {
                    lastAttempt = snap.attempt;
                    resetAttemptUI();
                }
            }
            const lineResults = Array.isArray(snap.lineResults) ? snap.lineResults : [];
            if (lineResults.length < lastLineResultCount) {
                lastLineResultCount = lineResults.length;
                hideLineScore();
            } else if (lineResults.length > lastLineResultCount) {
                lastLineResultCount = lineResults.length;
                const latestLine = lineResults[lineResults.length - 1];
                if (latestLine && !latestLine.noVoice && !snap.finalized) showLineScore(latestLine, now);
                else if (latestLine?.noVoice) hideLineScore();
            }
            if (snap.finalized) {
                displayScore = snap.score;
                if (!presentedFinalized) {
                    presentedFinalized = true;
                    void presentResult(snap);
                }
            } else if (typeof snap.liveScore === 'number') {
                displayScore = displayScore === null ? snap.liveScore : displayScore + (snap.liveScore - displayScore) * Math.min(1, dt * 6);
            }

            const layout = computeLayout(width, height);
            if (!snap.finalized && typeof snap.comboEvents === 'number' && snap.comboEvents > lastComboEvents) {
                comboPulse = 1;
                sendComboBursts(snap.comboEvents - lastComboEvents, layout);
                lastComboEvents = snap.comboEvents;
            }
            if (snap.finalized) lastComboEvents = 0;
            if (snap.activeLineIndex !== lastActiveLine) {
                if (snap.activeLineIndex >= 0 && playing && !snap.finalized) sendLineBursts(layout);
                lastActiveLine = snap.activeLineIndex;
            }
            comboPulse = Math.max(0, comboPulse - dt * 3.2);
            updateBursts(dt);
            drawScene(now, time, snap, playing, audio);
            updateAria(snap, playing, now);
        } catch (error) {
            console.warn('[ktv-karaoke] frame error', error);
        }
    }

    function drawStaticPreview() {
        ensureSize();
        const previewTime = finite(ctx?.staticTime) ? ctx.staticTime : 1.8;
        const raw = Array.isArray(ctx?.lines) ? ctx.lines : [];
        let time = previewTime;
        if (normalized.length > 0 && (time < normalized[0].start || time > normalized.at(-1).end)) {
            const first = normalized[0];
            time = first.start + (first.end - first.start) * 0.42;
        }
        const snap = {
            ...engine.snapshot(),
            finalized: false,
            liveScore: 94.6,
            grade: 'SS',
            breakdown: { pitch: 95, rhythm: 96, breath: 93 },
            combo: 12,
            activeLineIndex: findLineIndex(normalized, time),
            lineResults: [{
                lineIndex: Math.max(0, findLineIndex(normalized, time) - 1),
                lineNumber: 1,
                lineText: '上一句',
                start: time - 3.2,
                end: time - 0.8,
                score: 93,
                grade: 'SS',
                breakdown: { pitch: 93, rhythm: 92, breath: 95 },
                noVoice: false,
            }],
        };
        if (displayScore === null) displayScore = 94.6;
        referenceLane.length = 0;
        pitchLane.length = 0;
        const sampleCount = 64;
        for (let i = 0; i < sampleCount; i += 1) {
            const sampleTime = time - (sampleCount - 1 - i) * 0.125;
            const refMidi = clamp(62.2 + 3.6 * Math.sin(i * 0.24 + 0.5) + 1.7 * Math.sin(i * 0.1 + 1.9), 52, 79);
            referenceLane.push({ t: sampleTime, midi: refMidi, confidence: 0.9 });
            pitchLane.push({
                t: sampleTime,
                midi: refMidi + 0.34 * Math.sin(i * 0.7 + 0.2) + 0.18 * Math.sin(i * 1.9),
                rms: 0.06,
            });
        }
        const sampleLast = referenceLane[referenceLane.length - 1];
        referenceSnapshot = {
            midi: sampleLast.midi,
            hz: midiToHz(sampleLast.midi),
            confidence: 0.9,
            at: time,
        };
        const now = win.performance?.now?.() ?? Date.now();
        lineScorePopup = { result: snap.lineResults[0], at: now };
        lineScoreValueEl.textContent = '93';
        lineScoreGradeEl.textContent = 'SS';
        lineScoreEl.hidden = false;
        lineScoreEl.style.opacity = '1';
        lineScoreEl.style.transform = 'translateY(0) scale(1)';
        lineScoreEl.dataset.lineNumber = '1';
        drawScene(now, time, snap, false, { power: 0.4, spectrum: null });
        void raw;
    }

    function replayFromStart() {
        resultToken += 1;
        resultVisible = false;
        resultEl.hidden = true;
        setPanel(false);
        pendingRetry = { since: win.performance?.now?.() ?? Date.now() };
        const playback = folium?.playback;
        const seek = playback?.seekToLyricTime ?? playback?.seek;
        try {
            if (typeof seek === 'function') {
                Promise.resolve(seek.call(playback, 0)).then(() => {
                    if (disposed) return;
                    try { Promise.resolve(playback?.play?.()).catch(() => {}); } catch { /* ignore */ }
                }).catch(() => {});
            }
        } catch { /* the pendingRetry timeout below resumes scoring in place */ }
    }

    function restartAttempt() {
        const time = finite(readTime()) ? readTime() : lastTime;
        const last = normalized.at(-1);
        setPanel(false);
        if (last && time >= last.end - 0.25) {
            if (!staticMode) showToast('从头开始，重新评分', 'info', 1800);
            replayFromStart();
            return;
        }
        engine.restart(time);
        lastAttempt = engine.attempt;
        resetAttemptUI();
        if (!staticMode) showToast('已重新开始评分', 'info', 1800);
    }

    function onRetrySong() {
        replayFromStart();
    }

    function bindEvents() {
        micButton.addEventListener('click', () => {
            if (mic.state === 'active' || mic.state === 'requesting') stopMic({ announce: mic.state === 'active' });
            else void startMic();
        });
        settingsButton.addEventListener('click', () => setPanel(!panelOpen));
        pick('panel-close').addEventListener('click', () => setPanel(false));
        pick('restart').addEventListener('click', restartAttempt);
        sensInput.addEventListener('input', () => {
            prefsTouched = true;
            prefs.sensitivity = clamp(Number(sensInput.value) || 1, 0.5, 2.5);
            engine.setSensitivity(prefs.sensitivity);
            sensValue.textContent = `${prefs.sensitivity.toFixed(1)}×`;
            queueSavePrefs();
        });
        translationInput.addEventListener('change', () => {
            prefsTouched = true;
            prefs.showTranslation = translationInput.checked;
            queueSavePrefs();
        });
        pitchInput.addEventListener('change', () => {
            prefsTouched = true;
            prefs.showPitch = pitchInput.checked;
            queueSavePrefs();
        });
        neonInput.addEventListener('change', () => {
            prefsTouched = true;
            prefs.neon = neonInput.checked;
            queueSavePrefs();
        });
        monitorInput.addEventListener('change', () => {
            prefsTouched = true;
            prefs.monitor = monitorInput.checked;
            if (mic.state === 'active') {
                if (prefs.monitor) {
                    if (connectMonitor()) showToast('耳机耳返已开启，请佩戴耳机，外放可能产生啸叫。', 'success', 2800);
                    else showToast('耳返输出连接失败。请检查当前音频输出设备后重试。', 'error', 4500);
                } else {
                    disconnectMonitor();
                    showToast('耳机耳返已关闭。', 'info', 1800);
                }
            } else if (prefs.monitor) {
                showToast('耳机耳返已开启；开启麦克风后会从当前默认输出设备播放你的声音。请佩戴耳机避免啸叫。', 'info', 3400);
            }
            queueSavePrefs();
        });
        pick('dismiss').addEventListener('click', () => {
            resultVisible = false;
            resultEl.hidden = true;
            comboPulse = 0;
        });
        pick('retry').addEventListener('click', onRetrySong);
        doc.addEventListener('visibilitychange', onVisibilityChange);
    }

    bindEvents();
    syncPrefsUI();
    scoresReady = loadScores();
    void loadPrefs();
    const initialRaw = Array.isArray(ctx?.lines) ? ctx.lines : [];
    const initialTime = finite(ctx?.staticTime) ? ctx.staticTime : 0;
    resetAttemptUI();
    syncSongContext(initialTime);
    engine.restart(initialTime);
    lastAttempt = engine.attempt;
    bestScore = bestForSong(songKey);
    updateMicButton();
    ensureSize();

    let resizeObserver = null;
    const onResize = () => {
        try {
            ensureSize();
            if (panelOpen) positionToast();
            if (staticMode) drawStaticPreview();
        } catch (error) {
            console.warn('[ktv-karaoke] resize error', error);
        }
    };
    try {
        if (typeof win.ResizeObserver === 'function') {
            resizeObserver = new win.ResizeObserver(onResize);
            resizeObserver.observe(root);
        }
    } catch { /* window resize remains */ }
    win.addEventListener('resize', onResize);

    if (staticMode) {
        drawStaticPreview();
        // One extra frame after layout settles helps first-screen thumbnails.
        win.setTimeout(() => { if (!disposed) drawStaticPreview(); }, 60);
    } else {
        try {
            if (typeof ctx?.onFrame === 'function') ctx.onFrame(handleFrame);
            else {
                const loop = (ts) => {
                    if (disposed) return;
                    handleFrame(ts);
                    win.requestAnimationFrame(loop);
                };
                win.requestAnimationFrame(loop);
            }
        } catch (error) {
            showFatal(`KTV 舞台启动失败：${String(error?.message || error)}`);
        }
    }

    function dispose() {
        if (disposed) return;
        disposed = true;
        clearTimeout(toastTimer);
        clearTimeout(savePrefsTimer);
        releaseMic();
        doc.removeEventListener('visibilitychange', onVisibilityChange);
        win.removeEventListener('resize', onResize);
        try { resizeObserver?.disconnect(); } catch { /* ignore */ }
        root.remove();
    }
    try { ctx?.onDispose?.(dispose); } catch { /* the return value below is the primary cleanup */ }
    return dispose;
}

function ktvModeId(folium) {
    return `mod:${folium?.modId ?? MODE_ID}:${VISUALIZER_ID}`;
}

async function enterKtvMode(folium) {
    try {
        const result = await folium?.visualizer?.setMode?.(ktvModeId(folium));
        if (result && result.ok === false) throw new Error(result.reason || 'mode-switch-failed');
    } catch (error) {
        try { folium?.log?.warn?.('switch to KTV mode failed', error); } catch { /* ignore */ }
        try { folium?.ui?.toast?.('无法自动切换到 KTV 模式，请在歌词样式中选择“KTV 评分”。', { type: 'error' }); } catch { /* ignore */ }
    }
    try { folium?.ui?.navigate?.('player'); } catch { /* ignore */ }
}

function mountKtvBarButton(folium, container, ctx) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.ktvBar = 'true';
    button.setAttribute('aria-pressed', 'false');
    button.style.cssText = 'display:flex;align-items:center;justify-content:center;width:26px;height:26px;flex:none;border:0;border-radius:7px;padding:0;background:transparent;cursor:pointer;transition:opacity .16s ease,background-color .16s ease,transform .16s ease;';
    button.innerHTML = BAR_ICON;
    container.appendChild(button);

    const paint = () => {
        const active = (() => {
            try { return folium?.visualizer?.getMode?.() === ktvModeId(folium); } catch { return false; }
        })();
        let colors = null;
        try { colors = ctx?.getColors?.() || null; } catch { /* ignore */ }
        const base = colors?.text || colors?.fill || 'currentColor';
        const accent = colors?.fill || base;
        button.style.color = active ? accent : base;
        button.style.opacity = active ? '1' : '0.72';
        button.style.backgroundColor = active ? 'color-mix(in srgb, currentColor 16%, transparent)' : 'transparent';
        button.style.boxShadow = active ? 'inset 0 0 0 1px color-mix(in srgb, currentColor 32%, transparent)' : 'none';
        button.setAttribute('aria-pressed', String(active));
        button.dataset.active = active ? 'true' : 'false';
        const text = active ? 'KTV 模式已开启，点击进入播放页' : 'K歌模式 · 演唱评分';
        button.title = text;
        button.setAttribute('aria-label', text);
    };
    const onClick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        void enterKtvMode(folium);
    };
    const onEnter = () => {
        if (button.dataset.active === 'true') return;
        button.style.opacity = '1';
        button.style.backgroundColor = 'color-mix(in srgb, currentColor 10%, transparent)';
    };
    const onLeave = () => paint();
    button.addEventListener('click', onClick);
    button.addEventListener('mouseenter', onEnter);
    button.addEventListener('mouseleave', onLeave);
    let offMode = null;
    try {
        offMode = folium?.events?.on?.('visualizer.modeChanged', paint) ?? null;
    } catch { /* painting still works on mount and after clicks */ }
    paint();

    return () => {
        try { offMode?.(); } catch { /* ignore */ }
        button.removeEventListener('click', onClick);
        button.removeEventListener('mouseenter', onEnter);
        button.removeEventListener('mouseleave', onLeave);
        button.remove();
    };
}

export default function activate(folium) {
    const registerSafe = (registry, entry) => {
        try {
            registry?.register?.(entry);
            return true;
        } catch (error) {
            try { folium?.log?.warn?.(`register ${entry?.id ?? 'entry'} failed`, error); } catch { /* ignore */ }
            return false;
        }
    };

    registerSafe(folium?.registries?.visualizers, {
        id: VISUALIZER_ID,
        label: { 'zh-CN': 'KTV 评分', en: 'KTV Karaoke' },
        order: 60,
        mount: (container, ctx) => mountKaraoke(folium, container, ctx),
        hostLayers: { background: false, subtitles: false },
    });

    registerSafe(folium?.registries?.progressButtons, {
        id: 'ktv-entry',
        slot: 'progress.trailing',
        order: 425,
        hideWhenCollapsed: true,
        mount: (container, ctx) => mountKtvBarButton(folium, container, ctx),
    });

    registerSafe(folium?.registries?.commands, {
        id: 'open',
        label: { 'zh-CN': 'KTV K歌模式 · 演唱评分', en: 'KTV Karaoke · singing score' },
        run: () => enterKtvMode(folium),
    });

    return { id: MODE_ID };
}
