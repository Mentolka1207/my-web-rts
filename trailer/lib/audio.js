// trailer/lib/audio.js — звук трейлера тем же синтезатором игры (js/audio.js), без правки его кода.
//
// При съёмке вызовы soundEngine.play* записаны в журнал с номером кадра (sounds.json). Здесь в Chromium
// создаётся OfflineAudioContext на 60 с, 48 кГц, стерео; на время SoundEngine.init() window.AudioContext
// подменяется так, что движок игры получает этот офлайн-контекст. Для каждого кадра со звуками рендер
// приостанавливается (ctx.suspend(t)), и движок играет события этого кадра: методы читают ctx.currentTime,
// поэтому их собственные ограничители (canPlay, 18 событий за тик) работают как в игре.
//
// Эмбиент: startAmbient() игры на 0 с. Его setInterval (смена аккорда раз в 12 с по реальным часам)
// перехватывается, и тот же колбэк вызывается в заданные моменты таймлайна. Math.random засеян: подстройка
// тонов эмбиента и шумовой буфер взрывов одинаковы в каждом рендере.
//
// Микс — автоматизация громкости шин игры: эмбиент (musicGain) и эффекты (sfxGain).

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..', '..');
const SR = 48000;

async function renderAudio({ events, duration, chordTimes, music, sfx, randomSeed = 20261203 }) {
    const browser = await chromium.launch({ args: ['--mute-audio'] });
    try {
        const page = await browser.newPage();
        await page.setContent('<!DOCTYPE html><html><body></body></html>');
        await page.evaluate((seed) => {
            let s = seed >>> 0;
            Math.random = function () {
                let t = (s += 0x6D2B79F5) >>> 0;
                t = Math.imul(t ^ (t >>> 15), t | 1);
                t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            };
        }, randomSeed);
        await page.addScriptTag({ path: path.join(ROOT, 'js', 'audio.js') });
        const b64 = await page.evaluate(async ({ events, duration, chordTimes, music, sfx, SR }) => {
            const ctx = new OfflineAudioContext(2, Math.round(SR * duration), SR);
            const RealAC = window.AudioContext;
            window.AudioContext = function () { return ctx; };
            const eng = new SoundEngine();
            eng.init();
            window.AudioContext = RealAC;
            if (!eng.initialized) throw new Error('SoundEngine не инициализирован');
            // ensureContext() каждого play* делает ctx.resume(): офлайн-рендер возобновлялся бы, пока события кадра
            // ещё создаются, и звуки сдвигались бы на случайные доли кванта. Возобновляет рендер только этот скрипт.
            eng.ensureContext = () => {};

            // Автоматизация шин: значения — множители к уровню шины игры при громкости 100 %
            // (init() ставит его через setValueAtTime, поэтому .value до рендера ещё не обновлён: берём из js/audio.js:101, 106)
            const automate = (param, base, points) => {
                param.cancelScheduledValues(0);
                param.setValueAtTime(base * points[0][1], 0);
                for (const [t, v] of points.slice(1)) param.linearRampToValueAtTime(base * v, t);
            };
            automate(eng.musicGain.gain, 0.28, music);
            automate(eng.sfxGain.gain, 0.8, sfx);

            // Эмбиент игры: колбэк смены аккорда перехватывается
            let chordStep = null;
            const realSetInterval = window.setInterval;
            window.setInterval = (fn) => { chordStep = fn; return 0; };
            eng.startAmbient();
            window.setInterval = realSetInterval;

            // Группы событий по моментам времени (кадры и смены аккордов), округлённые до кванта рендера 128 сэмплов
            const groups = new Map();
            const q = (t) => Math.round(t * SR / 128) * 128 / SR;
            for (const e of events) {
                const t = q(e.time);
                if (t <= 0 || t >= duration) continue;
                if (!groups.has(t)) groups.set(t, []);
                groups.get(t).push(e);
            }
            for (const ct of chordTimes) {
                const t = q(ct);
                if (!groups.has(t)) groups.set(t, []);
                groups.get(t).unshift({ name: '__chord' });
            }
            const times = [...groups.keys()].sort((a, b) => a - b);
            let played = 0, chords = 0;
            for (const t of times) {
                ctx.suspend(t).then(() => {
                    eng.resetTickStats();
                    for (const e of groups.get(t)) {
                        if (e.name === '__chord') { chordStep(); chords++; continue; }
                        if (typeof eng[e.name] === 'function') { eng[e.name](...(e.args || [])); played++; }
                    }
                    ctx.resume().catch(() => {});
                });
            }
            const buf = await ctx.startRendering();
            // Float32 обоих каналов подряд → base64
            const L = buf.getChannelData(0), R = buf.getChannelData(1);
            const all = new Float32Array(L.length * 2);
            all.set(L, 0); all.set(R, L.length);
            const bytes = new Uint8Array(all.buffer);
            let bin = '';
            for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
            window.__stats = { played, chords, groups: times.length };
            return btoa(bin);
        }, { events, duration, chordTimes, music, sfx, SR });
        const stats = await page.evaluate(() => window.__stats);
        const raw = Buffer.from(b64, 'base64');
        const all = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
        const n = all.length / 2;
        return { L: all.subarray(0, n), R: all.subarray(n), stats };
    } finally {
        await browser.close();
    }
}

// Пиковая нормализация: пик выборок — targetDb dBFS
function normalize({ L, R }, targetDb) {
    let peak = 0;
    for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const gain = peak > 0 ? Math.pow(10, targetDb / 20) / peak : 1;
    for (let i = 0; i < L.length; i++) { L[i] *= gain; R[i] *= gain; }
    return { peakBefore: peak, gainDb: 20 * Math.log10(gain) };
}

// Громкость по окнам (RMS в dBFS), чтобы проверить, где самый громкий момент
function loudnessWindows({ L, R }, winSec = 0.4) {
    const w = Math.round(winSec * SR), out = [];
    for (let i = 0; i + w <= L.length; i += w) {
        let s = 0;
        for (let j = i; j < i + w; j++) s += L[j] * L[j] + R[j] * R[j];
        out.push({ t: +(i / SR).toFixed(2), db: +(10 * Math.log10(s / (2 * w) + 1e-12)).toFixed(1) });
    }
    return out;
}

// 32-битный float WAV, стерео
function writeWav(file, { L, R }) {
    const n = L.length, dataBytes = n * 2 * 4;
    const b = Buffer.alloc(44 + dataBytes);
    b.write('RIFF', 0); b.writeUInt32LE(36 + dataBytes, 4); b.write('WAVE', 8);
    b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(2, 22);
    b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 8, 28); b.writeUInt16LE(8, 32); b.writeUInt16LE(32, 34);
    b.write('data', 36); b.writeUInt32LE(dataBytes, 40);
    let o = 44;
    for (let i = 0; i < n; i++) { b.writeFloatLE(L[i], o); b.writeFloatLE(R[i], o + 4); o += 8; }
    fs.writeFileSync(file, b);
}

module.exports = { renderAudio, normalize, loudnessWindows, writeWav, SR };
