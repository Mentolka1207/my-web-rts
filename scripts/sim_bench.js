// =============================================================================
// scripts/sim_bench.js — детерминированный прогон боя без рендера: время симуляции и хэш состояния
//
// Загружает игровые модули (js/config.js … js/ai.js) в vm-контекст Node, как tests/gameplay.test.js,
// и гоняет обычный матч без Three.js-рендера: карта «Каньон», «Офицер», 60 союзников в штурм-марше
// на штаб врага и две волны. На каждый тик (1/30 с): перестройка spatial hash, stepUnitFSM союзников,
// updateEnemiesAI, расталкивание resolveSeparation и resolveUnitEnvironmentCollisions из main.js.
//
// Детерминизм: rtsPRNG.setSeed(12345), сид карты 424242, Math.random в контексте заменён LCG.
// Поэтому при одинаковом коде хэш итогового состояния (позиции, HP и состояния FSM всех юнитов)
// одинаков от прогона к прогону и от машины к машине. Время — медиана по прогонам.
//
// Зачем: проверить, что оптимизация не изменила поведение (хэш совпадает), и измерить её эффект.
// Сравнить две версии: node scripts/sim_bench.js --root <папка другой версии>, например git worktree.
//
// Запуск: node scripts/sim_bench.js [--maps 256,512,1024] [--ticks 1800] [--runs 5] [--root .] [--json]
// Это замер только JS-симуляции в Node: FPS и время кадра в браузере по нему не оценить.
// =============================================================================

const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function arg(name, def) {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : def;
}

const ROOT = path.resolve(arg('root', path.join(__dirname, '..')));
const MAPS = String(arg('maps', '256,512,1024')).split(',').map(s => s.trim()).filter(Boolean);
const TICKS = parseInt(arg('ticks', '1800'), 10);
const RUNS = parseInt(arg('runs', '5'), 10);
const AS_JSON = process.argv.includes('--json');

// Те же модули и в том же порядке, что подключает index.html (без рендера, UI и ввода)
const GAME_FILES = [
    'js/config.js', 'js/i18n.js', 'js/perlin.js', 'js/maps.js', 'js/prng.js', 'js/grid.js', 'js/spatialhash.js',
    'js/flowfield.js', 'js/fsm.js', 'js/scene.js', 'js/healthbar.js', 'js/models.js', 'js/units.js',
    'js/resources.js', 'js/ai.js'
];

// Исходник функции по имени: в старых версиях resolveUnitEnvironmentCollisions вложена в stepSimulation,
// поэтому main.js целиком не загружается (ему нужен WebGL-рендерер), а берётся только её текст
function extractFunction(source, name) {
    const start = source.indexOf(`function ${name}(`);
    if (start < 0) throw new Error(`В main.js не найдена функция ${name}`);
    let depth = 0;
    for (let i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw new Error(`Не найден конец функции ${name}`);
}

function createContext() {
    const ctx = vm.createContext({
        console: { log() {}, warn() {}, error() {} },
        performance,
        window: { addEventListener() {} },
        document: { getElementById: () => null, addEventListener() {} },
        setTimeout: () => 0,
        // Визуальные эффекты и звук в прогоне не нужны
        fireLaser: () => {},
        showTacticalAlert: () => {},
        syncSeedUI: () => {},
        spawnExplosion: () => {},
        spawnHitFlash: () => {},
        playSound: () => {},
        gameStarted: true,
        gameOver: false
    });
    ctx.globalThis = ctx;
    // Math.random контекста — LCG с фиксированным сидом (сид карты по умолчанию берётся из Math.random)
    vm.runInContext(
        '(() => { let s = 987654321; Math.random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); })()',
        ctx
    );
    const threePath = path.join(ROOT, 'libs', 'three.min.js');
    vm.runInContext(fs.readFileSync(threePath, 'utf8') + ';globalThis.THREE = THREE;', ctx, { filename: threePath });
    for (const rel of GAME_FILES) {
        const filename = path.join(ROOT, rel);
        vm.runInContext(fs.readFileSync(filename, 'utf8'), ctx, { filename });
    }
    const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8').replace(/\r\n/g, '\n');
    vm.runInContext(extractFunction(mainSrc, 'resolveUnitEnvironmentCollisions'), ctx);
    return ctx;
}

function runOnce(mapSize) {
    const ctx = createContext();
    const out = vm.runInContext(`(() => {
        currentMapSize = ${JSON.stringify(mapSize)};
        currentDifficulty = 'normal';
        rtsPRNG.setSeed(12345);
        currentMapSeed = 424242;
        applyMapToGrid('canyon');
        spatialGrid.resize(MAP_WORLD_SIZE, 4.0);
        units.length = 0;
        enemies.length = 0;
        // Штабы бессмертны: бой не должен закончиться раньше заданного числа тиков
        playerHQ.hp = 1e9;
        enemyHQ.hp = 1e9;

        // 60 союзников у своего штаба, типы по кругу
        const types = ['standard', 'scout', 'tank'];
        for (let k = 0; k < 60; k++) {
            const cell = findFreeCellNear(HQ_COL + (k % 8) - 4, HQ_ROW - 3 - Math.floor(k / 8));
            if (!cell) continue;
            const u = createUnit(cell.col, cell.row, types[k % 3]);
            if (u && units.indexOf(u) < 0) units.push(u);
        }
        // Штурм-марш на штаб врага по полю потока
        const ehq = enemyHQ.mesh.position;
        for (const u of units) {
            u.state = States.MOVE;
            u.attackMove = true;
            u.personalTarget = new THREE.Vector3(ehq.x, 0.75, ehq.z);
        }
        flowFieldGen.updateTarget(ENEMY_HQ_COL, ENEMY_HQ_ROW);
        waveNumber = 4;
        spawnWave();
        spawnWave();

        const events = createFSMEvents();
        const fsmCtx = {
            grid, gridSize: GRID_SIZE, cellSize: CELL_SIZE, halfWorld: MAP_WORLD_SIZE * 0.5,
            flowField: flowFieldGen, enemyHQ, enemies, hasLineOfSight, findBypassDirection,
            findNearest: (p, r, t) => spatialGrid.findNearest(p, r, t), events
        };
        const all = [];
        const dt = 1 / 30;
        let t = 0;
        const t0 = performance.now();
        for (let tick = 0; tick < ${TICKS}; tick++) {
            spatialGrid.clear();
            for (const u of units) if (u.hp > 0) spatialGrid.insert(u, false);
            for (const e of enemies) if (e.hp > 0) spatialGrid.insert(e, true);

            fsmCtx.gameTime = t;
            clearFSMEvents(events);
            for (const u of units) {
                if (u.hp <= 0) continue;
                stepUnitFSM(u, dt, fsmCtx);
                for (const d of events.damage) applyDamageToEnemy(d.target, d.amount);
                clearFSMEvents(events);
            }
            updateEnemiesAI(t, dt);

            for (let k = units.length - 1; k >= 0; k--) if (units[k].hp <= 0) units.splice(k, 1);
            for (let k = enemies.length - 1; k >= 0; k--) if (enemies[k].hp <= 0) enemies.splice(k, 1);

            all.length = 0;
            for (const u of units) all.push(u);
            for (const e of enemies) all.push(e);
            spatialGrid.resolveSeparation(all);
            for (const u of all) resolveUnitEnvironmentCollisions(u);
            t += dt;
        }
        const ms = performance.now() - t0;
        const state = units.map(u => [u.mesh.position.x, u.mesh.position.z, u.hp, u.state])
            .concat(enemies.map(e => [e.mesh.position.x, e.mesh.position.z, e.hp, e.state]));
        return { ms, allies: units.length, enemies: enemies.length, state: JSON.stringify(state) };
    })()`, ctx);
    return {
        ms: out.ms,
        allies: out.allies,
        enemies: out.enemies,
        hash: crypto.createHash('sha256').update(out.state).digest('hex')
    };
}

function median(values) {
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const results = [];
let deterministic = true;
for (const map of MAPS) {
    const runs = [];
    for (let r = 0; r < RUNS; r++) runs.push(runOnce(map));
    const hashes = new Set(runs.map(x => x.hash));
    if (hashes.size !== 1) deterministic = false;
    const med = median(runs.map(x => x.ms));
    results.push({
        map,
        ticks: TICKS,
        runsMs: runs.map(x => +x.ms.toFixed(1)),
        medianMs: +med.toFixed(1),
        msPerTick: +(med / TICKS).toFixed(3),
        allies: runs[0].allies,
        enemies: runs[0].enemies,
        hash: runs[0].hash,
        deterministic: hashes.size === 1
    });
}

if (AS_JSON) {
    console.log(JSON.stringify({ root: ROOT, node: process.version, results }, null, 2));
} else {
    console.log(`sim_bench: ${ROOT}`);
    console.log(`Node ${process.version}, ${TICKS} тиков, прогонов: ${RUNS}\n`);
    console.log('Карта | Медиана, мс | мс на тик | Союзников / врагов в конце | Хэш состояния');
    for (const r of results) {
        console.log(`${r.map.padEnd(5)} | ${String(r.medianMs).padStart(11)} | ${r.msPerTick.toFixed(3).padStart(9)} | ` +
            `${String(r.allies).padStart(2)} / ${String(r.enemies).padEnd(2)}${' '.repeat(21)} | ${r.hash.slice(0, 16)}` +
            (r.deterministic ? '' : '  ⚠ хэш отличается между прогонами'));
    }
}
if (!deterministic) {
    console.error('\nОшибка: хэш состояния отличается между прогонами — прогон недетерминирован.');
    process.exit(1);
}
