// trailer/assemble.js — звук и сборка видео из кадров trailer/render.js.
//
//   node trailer/assemble.js                 черновик: trailer/out/draft/tabhold_trailer_draft.mp4 (540×960)
//   node trailer/assemble.js --quality final финал: trailer/out/final/tabhold_trailer.mp4 (1080×1920, CRF 18)
//
// Звук: trailer/lib/audio.js рендерит журнал sounds.json синтезатором игры в WAV (48 кГц, стерео),
// пик нормализуется до −2 dBFS (после AAC итог проверяется: не выше −1 dBFS). Видео: H.264 yuv420p, 30 fps,
// AAC, +faststart. Итог проверяется ffprobe.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { ROOT } = require('./lib/harness');
const { TIMELINE, TOTAL_FRAMES, FPS, shotById } = require('./lib/timeline');
const { renderAudio, normalize, loudnessWindows, writeWav } = require('./lib/audio');

function arg(name, def) {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : def;
}
const QUALITY = arg('quality', 'draft');
const OUT = path.join(ROOT, 'trailer', 'out', arg('out', QUALITY));   // как --out в render.js
const SIZE = QUALITY === 'final' ? [1080, 1920] : [540, 960];
const FRAMES = path.join(OUT, 'frames');
const MP4 = path.join(OUT, QUALITY === 'final' ? 'tabhold_trailer.mp4' : 'tabhold_trailer_draft.mp4');
const DURATION = TOTAL_FRAMES / FPS;

const sec = (id, frame = 0) => (shotById(id).start + frame) / FPS;

async function main() {
    // 1. Все кадры на месте, без пропусков
    const missing = [];
    for (let g = 0; g < TOTAL_FRAMES; g++) if (!fs.existsSync(path.join(FRAMES, `f${String(g).padStart(4, '0')}.png`))) missing.push(g);
    if (missing.length) throw new Error(`нет ${missing.length} кадров, первый — ${missing[0]}`);

    // 2. События звука: из журнала съёмки; метки паузы — для микса
    const log = JSON.parse(fs.readFileSync(path.join(OUT, 'sounds.json'), 'utf8'));
    const SKIP = new Set(['playGameOver', 'startAmbient', 'stopAmbient']);   // конец матча не звучит; эмбиент ведём сами
    const events = [], marks = {};
    for (const shot of TIMELINE) {
        for (const e of log[shot.id] || []) {
            if (e.name === 'mark') { marks[e.args[0]] = e.frame / FPS; continue; }
            if (SKIP.has(e.name)) continue;
            events.push({ time: e.frame / FPS, name: e.name, args: e.args });
        }
    }
    if (marks.pause === undefined || marks.resume === undefined) throw new Error('нет меток паузы в журнале s04');

    // Эмбиент: аккорды A → G → F → A сменяются на склейках у смены плана (в игре — раз в 12 с)
    const chordTimes = [sec('s04'), sec('s06'), sec('s08')];
    // Эмбиент тихо на хуке, нарастает к 8 с, затихает после победы и уходит в тишину к 60 с
    const music = [[0, 0.5], [3, 0.55], [8, 1.0], [sec('s09'), 1.0], [sec('s10'), 0.7], [DURATION - 0.3, 0.0], [DURATION, 0.0]];
    // Эффекты: на паузе уходят в ноль и возвращаются после «Resume»; на финальном кадре их нет
    const sfx = [[0, 1], [marks.pause, 1], [marks.pause + 0.25, 0], [marks.resume, 0], [marks.resume + 0.4, 1],
        [sec('s10') - 0.5, 1], [sec('s10'), 0], [DURATION, 0]];

    console.log(`звук: ${events.length} событий, пауза ${marks.pause.toFixed(2)}–${marks.resume.toFixed(2)} с`);
    const audio = await renderAudio({ events, duration: DURATION, chordTimes, music, sfx });
    console.log(`  сыграно ${audio.stats.played}, смен аккорда ${audio.stats.chords}`);
    const norm = normalize(audio, -2.0);
    console.log(`  пик до нормализации ${(20 * Math.log10(norm.peakBefore)).toFixed(1)} dBFS, усиление ${norm.gainDb.toFixed(1)} dB`);
    const win = loudnessWindows(audio);
    const top = [...win].sort((a, b) => b.db - a.db).slice(0, 5);
    console.log(`  самые громкие окна 0,4 с: ${top.map(w => `${w.t}s ${w.db}dB`).join(', ')}`);
    const bossDeath = (log.s08 || []).find(e => e.name === 'playExplosion' && e.args[0] >= 2.2);
    if (bossDeath) console.log(`  взрыв Левиафана: ${(bossDeath.frame / FPS).toFixed(2)} с`);
    const wav = path.join(OUT, 'audio.wav');
    writeWav(wav, audio);
    fs.writeFileSync(path.join(OUT, 'loudness.json'), JSON.stringify(win));

    // 3. Видео
    const crf = QUALITY === 'final' ? '18' : '23';
    // Видео пишется во временный файл и заменяет прежнее только после проверки
    const STAGED = MP4.replace(/\.mp4$/, '.partial.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y',
        '-framerate', String(FPS), '-i', path.join(FRAMES, 'f%04d.png'),
        '-i', wav,
        '-c:v', 'libx264', '-preset', QUALITY === 'final' ? 'slow' : 'medium', '-crf', crf, '-pix_fmt', 'yuv420p', '-r', String(FPS),
        '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
        '-frames:v', String(TOTAL_FRAMES), '-movflags', '+faststart', STAGED], { stdio: 'inherit' });

    // 4. Проверка ffprobe и истинного пика
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-count_frames', '-of', 'json', STAGED]).toString());
    const v = probe.streams.find(s => s.codec_type === 'video'), a = probe.streams.find(s => s.codec_type === 'audio');
    const report = {
        file: path.relative(ROOT, MP4),
        video: `${v.codec_name} ${v.width}×${v.height} ${v.pix_fmt} ${v.r_frame_rate} кадров ${v.nb_read_frames}`,
        audio: `${a.codec_name} ${a.sample_rate} Гц ${a.channels} кан.`,
        duration: +(+probe.format.duration).toFixed(3)
    };
    const ebur = spawnSync('ffmpeg', ['-v', 'info', '-nostats', '-i', STAGED, '-map', '0:a', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
        { encoding: 'utf8' }).stderr;
    const summary = ebur.slice(ebur.lastIndexOf('Summary:'));
    const tp = summary.match(/True peak:\s+Peak:\s+(-?[\d.]+)/);
    const il = summary.match(/Integrated loudness:\s+I:\s+(-?[\d.]+)/);
    report.truePeakDb = tp ? +tp[1] : null;
    report.integratedLufs = il ? +il[1] : null;
    const ok = v.width === SIZE[0] && v.height === SIZE[1] && Math.abs(report.duration - 60) <= 0.2 && +v.nb_read_frames === TOTAL_FRAMES &&
        v.pix_fmt === 'yuv420p' && a.sample_rate === '48000' && a.channels === 2 && report.truePeakDb !== null && report.truePeakDb <= -1;
    report.ok = ok;
    const reportFile = path.join(OUT, 'report.json');
    if (ok) {
        fs.renameSync(STAGED, MP4);
        fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
        console.log(report);
    } else {
        // Прежнее проверенное видео и его отчёт не трогаются; забракованное остаётся рядом для разбора
        report.file = path.relative(ROOT, STAGED);
        fs.writeFileSync(path.join(OUT, 'report.partial.json'), JSON.stringify(report, null, 2));
        console.error('проверка не пройдена, видео не заменено:', report);
        process.exitCode = 1;
    }
    return report;
}

main().catch(e => { console.error(e); process.exit(1); });
