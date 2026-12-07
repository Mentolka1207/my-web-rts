// trailer/lib/harness.js — покадровая съёмка Tabhold из настоящей игры.
//
// Код игры не меняется: всё, что нужно для съёмки, делается снаружи, из Playwright.
//  * Время страницы фиктивное (page.clock): тревоги на setTimeout живут по игровому таймлайну, а не по часам.
//  * Math.random засеян Mulberry32 до загрузки скриптов: частицы, вспышки и текстуры повторяются от дубля к дублю.
//  * Цикл requestAnimationFrame остановлен; на каждый кадр видео скрипт сам шагает stepSimulation(1/30)
//    (как fastForward в e2e/fixtures.js) и вызывает animate(ts) игры — тот же рендер с частицами и эффектами.
//  * Звуки не играются, а пишутся в журнал (тип, аргументы, номер кадра) — их потом рендерит audio.js в WAV.
//
// Интерфейс игры на английском. Окно паузы не открывается: цикл заморожен через isGamePaused напрямую,
// как в scripts/playtest_waves.js, а не через setGamePaused.

const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..', '..');
const FPS = 30;

// Свободен ли порт: иначе страница может загрузиться с чужого сервера, а наш тихо упадёт на EADDRINUSE
function assertPortFree(port) {
    return new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once('error', () => reject(new Error(`порт ${port} уже занят: закройте процесс на нём или задайте другой port`)));
        probe.listen(port, '127.0.0.1', () => probe.close(resolve));
    });
}

// Статический сервер e2e/serve.js. Готов, когда сам дочерний процесс напечатал, что слушает порт:
// так страница точно грузится с нашего сервера, а не с чужого на том же порту.
async function startServer(port, timeoutMs = 10000) {
    await assertPortFree(port);
    const server = spawn(process.execPath, [path.join(ROOT, 'e2e/serve.js')], {
        env: { ...process.env, E2E_PORT: String(port) }, stdio: ['ignore', 'pipe', 'ignore']
    });
    return new Promise((resolve, reject) => {
        let out = '';
        const fail = (err) => { clearTimeout(timer); server.kill(); reject(err); };
        const timer = setTimeout(() => fail(new Error(`сервер не ответил за ${timeoutMs} мс`)), timeoutMs);
        server.once('error', fail);
        server.once('exit', (code) => fail(new Error(`сервер завершился до запуска (код ${code})`)));
        server.stdout.on('data', (d) => {
            out += d;
            if (out.includes(`127.0.0.1:${port}/`)) {
                clearTimeout(timer);
                server.removeAllListeners('exit');
                server.removeAllListeners('error');
                server.stdout.resume();
                resolve(server);
            }
        });
    });
}

// Скрипт до загрузки страницы: засеянный Math.random, английский язык, обучение пройдено
function initScript({ randomSeed }) {
    let s = randomSeed >>> 0;
    Math.random = function () {
        let t = (s += 0x6D2B79F5) >>> 0;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    localStorage.setItem('rts_neo_profile_v2', JSON.stringify({ schema: 2, tutorialCompleted: true }));
    localStorage.setItem('rts_neo_settings_v2', JSON.stringify({ schema: 2, language: 'en' }));
}

class Take {
    constructor(opts = {}) {
        this.width = opts.width || 540;
        this.height = opts.height || 960;
        this.dpr = opts.dpr || 1;
        this.port = opts.port || 4191;
        this.mapSize = opts.mapSize || '256';
        this.map = opts.map || 'canyon';
        this.mapSeed = String(opts.mapSeed || '11');
        this.difficulty = opts.difficulty || 'normal';
        this.randomSeed = opts.randomSeed || 20261203;
        this.outDir = opts.outDir;
        this.gpu = !!opts.gpu;   // WebGL на видеокарте (ANGLE / D3D11) вместо программного SwiftShader
        this.frame = 0;          // номер записанного кадра
        this.sounds = [];        // журнал звуков: { frame, sub, name, args }
        this.msCarry = 0;
    }

    // Если подготовка падает на полпути, open() сам закрывает браузер и сервер: вызывающий код
    // попадает в свой finally с close() только после успешного open().
    async open() {
        try {
            return await this.openInner();
        } catch (e) {
            await this.close().catch(() => {});
            throw e;
        }
    }

    async openInner() {
        this.server = await startServer(this.port);
        // --force-high-performance-gpu: на ноутбуке с двумя видеокартами ANGLE берёт дискретную, а не встроенную
        const gpuArgs = this.gpu ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--force-high-performance-gpu'] : [];
        this.browser = await chromium.launch({ args: ['--hide-scrollbars', '--mute-audio', ...gpuArgs] });
        this.context = await this.browser.newContext({
            viewport: { width: this.width, height: this.height }, deviceScaleFactor: this.dpr
        });
        const page = this.page = await this.context.newPage();
        this.errors = [];
        page.on('pageerror', e => this.errors.push(e.message));
        page.on('console', m => { if (m.type() === 'error') this.errors.push(m.text()); });
        // Часы страницы стоят с самого начала: меню и матч не делают ни одного кадра по реальному времени,
        // поэтому поток Math.random и состояние сцены одинаковы в каждом дубле
        await page.clock.install({ time: new Date('2026-12-03T12:00:00Z') });
        await page.clock.pauseAt(new Date('2026-12-03T12:00:01Z'));
        await page.addInitScript(initScript, { randomSeed: this.randomSeed });
        await page.goto(`http://127.0.0.1:${this.port}/index.html`);
        for (let i = 0; !(await page.evaluate(() => typeof startGame === 'function' && typeof renderer !== 'undefined')); i++) {
            if (i > 100) throw new Error('игра не загрузилась');
            await new Promise(r => setTimeout(r, 100));
        }
        await page.evaluate(([z, m, s, d]) => { setDifficulty(d); setMapSize(z); selectMap(m); setMapSeed(s, true); },
            [this.mapSize, this.map, this.mapSeed, this.difficulty]);
        await page.evaluate(() => {
            window.__trailer = { ts: 0, log: [] };
            // Звуки: журнал вместо Web Audio (рендер в WAV — trailer/lib/audio.js)
            const names = ['playLaser', 'playHit', 'playExplosion', 'playOrder', 'playSelect', 'playProduce',
                'playCapture', 'playAbility', 'playWave', 'playAlert', 'playGameOver', 'startAmbient', 'stopAmbient'];
            for (const n of names) {
                soundEngine[n] = function (...args) { window.__trailer.log.push({ name: n, args }); };
            }
            soundEngine.ensureContext = () => {};
        });
        await page.getByRole('button', { name: /^▶?\s*Play$/ }).first().click();
        await page.evaluate(() => {
            if (!gameStarted) throw new Error('матч не стартовал');
            isGamePaused = true;                         // реальный цикл не шагает симуляцию
            window.requestAnimationFrame = () => 0;      // и больше не перезапускает animate
        });
        await page.clock.runFor(50);                     // выпустить кадр, поставленный в очередь до подмены
        await page.mouse.move(this.width / 2, this.height * 0.92);  // курсор над полем, а не над кнопкой
        await page.evaluate(() => {
            window.__trailer.ts = performance.now();
            window.__trailer.log.length = 0;
            animate(window.__trailer.ts);                // прогрев: дельта таймера отсчитывается отсюда
        });
        await page.addScriptTag({ path: path.join(__dirname, 'page_helpers.js') });
        return this;
    }

    // Камера: игровая (camPivot / camZoomDist) или своя поза для постановочных планов.
    // applyCameraTransform — глобальная функция игры; на время постановки она подменяется, потом возвращается.
    async staged(on) {
        await this.page.evaluate((on) => {
            const T = window.__trailer;
            if (on && !T.origApply) {
                T.origApply = window.applyCameraTransform;
                T.origFov = camera.fov;
                window.applyCameraTransform = () => {};
            } else if (!on && T.origApply) {
                window.applyCameraTransform = T.origApply;
                camera.fov = T.origFov;
                camera.updateProjectionMatrix();
                T.origApply = null;
                applyCameraTransform();
            }
        }, on);
    }

    // Спрятать интерфейс игры (постановочные планы). keep — селекторы, которые остаются видимыми.
    async hud(visible, keep = []) {
        await this.page.evaluate(([visible, keep]) => {
            let st = document.getElementById('trailer-hide-hud');
            if (visible) { if (st) st.remove(); return; }
            if (!st) { st = document.createElement('style'); st.id = 'trailer-hide-hud'; document.head.appendChild(st); }
            // visibility наследуется, но потомок может её вернуть: так тревога остаётся видна внутри скрытого #hud-top
            st.textContent = `body > *:not(#canvas-container) { visibility: hidden !important; }` +
                keep.map(s => `${s} { visibility: visible !important; }`).join('');
        }, [visible, keep]);
    }

    // Выполнить код в странице (настройка сцены, приказы, камера)
    eval(fn, arg) { return this.page.evaluate(fn, arg); }

    // Шагнуть симуляцию на n тиков без съёмки (перемотка между планами)
    async advance(sec) {
        await this.page.evaluate((sec) => {
            const ticks = Math.round(sec * 30);
            for (let i = 0; i < ticks && !gameOver; i++) {
                stepSimulation(1 / 30, simElapsedTime);
                simElapsedTime += 1 / 30;
            }
            window.__trailer.log.length = 0;     // звуки перемотки в трейлер не идут
        }, sec);
        await this.page.clock.runFor(Math.round(sec * 1000));
    }

    // Один кадр видео: [simTicks] шагов симуляции, затем animate(ts) с дельтой 1/30 с и снимок.
    // before — функция, которая выполняется в странице перед рендером (камера плана и т.п.), с аргументом beforeArg.
    // dry — только симуляция, без рендера и снимка (расчётный прогон). Возвращает звуки этого кадра.
    async shoot(file, { simTicks = 1, before = null, beforeArg = null, renderDelta = 1 / FPS, dry = false } = {}) {
        const log = await this.page.evaluate(([ticks, beforeSrc, beforeArg, dt, dry]) => {
            const T = window.__trailer;
            for (let i = 0; i < ticks && !gameOver; i++) {
                stepSimulation(1 / 30, simElapsedTime);
                simElapsedTime += 1 / 30;
            }
            if (beforeSrc) (0, eval)('(' + beforeSrc + ')')(beforeArg);
            T.ts += dt * 1000;
            if (!dry) animate(T.ts);
            else updateCamera(0);       // без рендера камера всё равно ставится: от неё зависят клики ПКМ
            // CSS-переходы и анимации (наведение, затухание тревоги) тоже идут по времени видео, а не по часам
            for (const a of document.getAnimations()) {
                if (a.__vt === undefined) { a.__vt = 0; a.pause(); } else a.__vt += dt * 1000;
                a.currentTime = a.__vt;
            }
            return T.log.splice(0);
        }, [simTicks, before ? before.toString() : null, beforeArg, renderDelta, dry]);
        // Таймеры страницы (тревоги, 4.5 с) идут по таймлайну видео: 33/33/34 мс
        this.msCarry += renderDelta * 1000;
        const ms = Math.floor(this.msCarry);
        this.msCarry -= ms;
        if (ms > 0) await this.page.clock.runFor(ms);
        if (file && !dry) await this.page.screenshot({ path: file, type: 'png' });
        this.frame++;
        return log;
    }

    // Центр элемента интерфейса на экране (для кликов мышью)
    async centerOf(selector) {
        return this.page.evaluate((sel) => {
            const r = document.querySelector(sel).getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }, selector);
    }

    async close() {
        try { if (this.browser) await this.browser.close(); } finally {
            // Дождаться выхода сервера: следующий дубль проверяет, что порт свободен
            const server = this.server;
            if (server && server.exitCode === null && server.signalCode === null) {
                const exited = new Promise(r => server.once('exit', r));
                server.kill();
                await exited;
            }
            this.browser = null;
            this.server = null;
        }
    }
}

module.exports = { Take, ROOT, FPS };
