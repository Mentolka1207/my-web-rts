// trailer/render.js — покадровая съёмка трейлера Tabhold из настоящей игры.
//
//   node trailer/render.js                         черновик 540×960, все планы
//   node trailer/render.js --quality final         финал: тот же кадр 540×960 CSS при deviceScaleFactor 2 = 1080×1920
//   node trailer/render.js --only s07,s08          переснять только эти планы (дубль всё равно прогоняется целиком,
//                                                  чтобы состояние матча совпало кадр в кадр; PNG пишутся только для них)
//   node trailer/render.js --sample 15             для проверки композиции: писать каждый 15-й кадр
//
// Кадры: trailer/out/<quality>/frames/f0000.png …; журнал звуков: trailer/out/<quality>/sounds.json.
// Звук и сборка видео: node trailer/assemble.js --quality <quality>.

const fs = require('node:fs');
const path = require('node:path');
const { Take, ROOT, FPS } = require('./lib/harness');
const { TIMELINE, shotById } = require('./lib/timeline');

function arg(name, def) {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : def;
}
const QUALITY = arg('quality', 'draft');
const ONLY = arg('only', '') ? new Set(arg('only').split(',')) : null;
const SAMPLE = Number(arg('sample', '1'));
if (!Number.isInteger(SAMPLE) || SAMPLE < 1) {
    console.error(`--sample должен быть целым числом ≥ 1, получено: ${arg('sample')}`);
    process.exit(1);
}
const DPR = QUALITY === 'final' ? 2 : 1;
const GPU = process.argv.includes('--gpu');   // WebGL на видеокарте (см. lib/harness.js)
// Прогон с --sample пишет не все кадры, поэтому по умолчанию идёт в свою папку <качество>_sample:
// иначе в папке, из которой собирается видео, смешались бы кадры и журнал звука разных прогонов.
const OUT = path.join(ROOT, 'trailer', 'out', arg('out', SAMPLE > 1 ? `${QUALITY}_sample` : QUALITY));
const FRAMES = path.join(OUT, 'frames');
fs.mkdirSync(FRAMES, { recursive: true });

const framePath = (g) => path.join(FRAMES, `f${String(g).padStart(4, '0')}.png`);

// Звуки всего трейлера: { frame, name, args }; каждый дубль переписывает свои планы
const soundsFile = path.join(OUT, 'sounds.json');
const sounds = fs.existsSync(soundsFile) ? JSON.parse(fs.readFileSync(soundsFile, 'utf8')) : {};

// Запись кадров плана: rec(take, 's03', n, opts) пишет следующие n кадров плана подряд.
// opts.before(arg) выполняется в странице перед рендером кадра; arg = { i, n, k, ...opts.arg }, где i — номер кадра
// внутри этого вызова, k — 0…1. opts.onFrame(i) — действие в Node перед кадром (клик, клавиша).
// dry — расчётный прогон: те же шаги симуляции, без рендера, снимков и звука.
function makeRec(cursors, dry) {
    return async function rec(take, id, n, opts = {}) {
        const shot = shotById(id);
        const from = cursors[id] ?? 0;
        if (from + n > shot.frames) throw new Error(`${id}: ${from + n} кадров больше длины плана ${shot.frames}`);
        if (!dry) { sounds[id] ||= []; if (from === 0) sounds[id].length = 0; }
        for (let i = 0; i < n; i++) {
            const g = shot.start + from + i;
            if (opts.onFrame) await opts.onFrame(i);
            const write = !dry && (!ONLY || ONLY.has(id)) && (g % SAMPLE === 0);
            const ev = await take.shoot(write ? framePath(g) : null, {
                simTicks: opts.simTicks ?? 1,
                before: opts.before || null,
                beforeArg: { i, n, k: n > 1 ? i / (n - 1) : 0, ...(opts.arg || {}) },
                dry
            });
            if (!dry) for (const e of ev) sounds[id].push({ frame: g, name: e.name, args: e.args });
        }
        cursors[id] = from + n;
    };
}

const cursors = {};
function checkShotsComplete(ids) {
    for (const id of ids) {
        const shot = shotById(id);
        if ((cursors[id] ?? 0) !== shot.frames) throw new Error(`${id}: записано ${cursors[id] ?? 0} из ${shot.frames} кадров`);
    }
}

const TAKES = {
    swarm: require('./takes/swarm'),
    match: require('./takes/match'),
    units: require('./takes/units'),
    endcard: require('./takes/endcard')
};

async function main() {
    const wanted = ONLY ? Object.keys(TAKES).filter(k => TAKES[k].shots.some(s => ONLY.has(s))) : Object.keys(TAKES);
    for (const name of wanted) {
        const mod = TAKES[name];
        const t0 = Date.now();
        console.log(`дубль ${name}: планы ${mod.shots.join(', ')}`);
        if (mod.endcard) {
            await mod.run({ rec: null, framePath, dpr: DPR, only: ONLY, sample: SAMPLE, cursors });
        } else {
            const log = (...a) => console.log(`  ${name}:`, ...a);
            const plan = {};
            if (mod.needsPlan) {
                // Расчётный прогон того же дубля без рендера: замеры для склеек
                const dryTake = new Take({ dpr: DPR, gpu: GPU, ...(mod.options || {}) });
                await dryTake.open();
                try { await mod.run(dryTake, { rec: makeRec({}, true), log, dry: true, plan }); }
                finally { await dryTake.close(); }
            }
            const take = new Take({ dpr: DPR, gpu: GPU, ...(mod.options || {}) });
            await take.open();
            try {
                await mod.run(take, { rec: makeRec(cursors, false), log, dry: false, plan });
                if (take.errors.length) console.warn(`  ошибки страницы: ${take.errors.join(' | ')}`);
            } finally {
                await take.close();
            }
        }
        checkShotsComplete(mod.shots);
        fs.writeFileSync(soundsFile, JSON.stringify(sounds, null, 1));
        console.log(`  готово за ${Math.round((Date.now() - t0) / 1000)} с`);
    }
}

main().catch(e => { console.error(e); process.exit(1); });

module.exports = { FPS };
