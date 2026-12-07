// Дубль «матч» — один непрерывный матч (Каньон, сид 11, нормальная сложность), планы s03, s04, s06, s07, s08, s09.
// Игрок — скрипт: производство кнопками интерфейса, Ctrl+A, строй [Z], ПКМ, пауза [P] и клик «Resume» мышью.
// Между планами симуляция перематывается тем же шагом 1/30 с (как fastForward в e2e/fixtures.js).
// Номера волн и энергия выставлены из скрипта, код игры не меняется: волна 5 — обычная, волна 10 — Левиафан.
//
// Перед съёмкой render.js прогоняет дубль вхолостую (dry, без рендера) и замеряет, через сколько тиков после
// появления Левиафана пробит его щит и он погибает: по этим числам ставятся склейки плана s08.

const DEF = { x: -97, z: -93 };          // центр линии обороны: на пути волн к штабу, в кадре вместе со штабом
const HQ_BACK = { x: -110, z: -108 };     // куда рой возвращается после победы

module.exports = {
    shots: ['s03', 's04', 's06', 's07', 's08', 's09'],
    options: { map: 'canyon', mapSeed: '11' },
    needsPlan: true,

    async run(take, { rec, log, dry, plan }) {
        const page = take.page;
        const click = async (sel) => {
            const p = await take.centerOf(sel);
            await page.mouse.click(p.x, p.y);
            await page.mouse.move(270, 880);          // курсор уходит с кнопки на пустое поле (курсор в кадре не виден)
        };
        const mark = (name) => take.eval((n) => window.__trailer.log.push({ name: 'mark', args: [n] }), name);

        // --- Подготовка: армия у штаба, до волны 5 — 17 с
        await take.eval((DEF) => {
            window.DEF = DEF;
            TR.clear();
            waveNumber = 4;
            energy = 5000;
            for (const b of ['standard', 'standard', 'tank', 'standard', 'scout', 'standard', 'standard', 'tank',
                'standard', 'scout', 'standard', 'standard', 'tank', 'standard']) produceUnit(b);
            energy = 520;
            updateResourceUI();
        }, DEF);
        await take.advance(2);
        await take.eval(() => { waveTimer = 17; waveWarningGiven = false; updateWaveUI(); TR.gameCam(-109, -105, 58); });

        // --- s03: игрок достраивает оборону и ставит её шеренгой
        const clicks = { 18: '#produce-btn', 40: '#tank-btn', 62: '#produce-btn', 82: '#scout-btn' };
        await rec(take, 's03', 180, {
            onFrame: async (i) => {
                if (clicks[i]) await click(clicks[i]);
                if (i === 104) await page.keyboard.press('Control+A');
                if (i === 112) await page.keyboard.press('z');
                if (i === 122) {
                    const p = await take.eval(({ x, z }) => {
                        const v = new THREE.Vector3(x, 0, z).project(camera);
                        return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
                    }, DEF);
                    await page.mouse.click(p.x, p.y, { button: 'right' });
                    await page.mouse.move(270, 880);      // иначе окно паузы откроется под курсором с подсветкой кнопки
                }
            },
            before: ({ k }) => {
                const e = TR.ease(k);
                TR.gameCam(TR.lerp(-109, -104, e), TR.lerp(-105, -98, e), TR.lerp(58, 62, e));
            }
        });

        // --- s04: настоящая пауза перед волной: предупреждение, [P], окно паузы, «Resume»
        const camHold = () => TR.gameCam(-104, -98, 62);
        await rec(take, 's04', 45, { before: camHold });   // на ~30-м кадре — тревога «волна через 10 с»
        await take.eval(() => { isGamePaused = false; });
        await page.keyboard.press('p');                     // togglePause → setGamePaused(true) → окно паузы
        await mark('pause');
        await rec(take, 's04', 95, { simTicks: 0, before: camHold, onFrame: async (i) => {
            if (i === 70) {
                const p = await take.centerOf('#pause-overlay button.primary-btn');
                await page.mouse.move(p.x, p.y, { steps: 1 });
            }
        } });
        {
            const p = await take.centerOf('#pause-overlay button.primary-btn');
            await page.mouse.click(p.x, p.y);              // «Resume»: setGamePaused(false)
            await take.eval(() => { isGamePaused = true; });   // цикл снова заморожен, шагаем сами
            await page.mouse.move(270, 880);
            await mark('resume');
        }
        await rec(take, 's04', 40, { before: camHold });

        // --- s06: волна 5 появляется у штаба врага (угол карты) и идёт к обороне
        await take.eval(() => { for (const u of units) u.selected = false; });
        await take.advance(Math.max(0, await take.eval(() => waveTimer) - 0.5));
        await rec(take, 's06', 75, {
            before: ({ k }) => { const e = TR.ease(k); TR.gameCam(TR.lerp(115, 112, e), TR.lerp(111, 108, e), TR.lerp(58, 62, e)); }
        });
        // Перемотка марша. Следующие волны на это время отложены (иначе к Левиафану армии не останется);
        // в кадре таймер снова идёт. План продолжается, когда половина волны ближе 26 ед. к центру обороны.
        const marchSec = await take.eval(() => {
            const keepTimer = waveTimer;
            waveTimer = 99999;
            const wave = () => enemies.filter(e => e.isWaveUnit && e.hp > 0);
            const medianDist = () => {
                const a = TR.center(units), d = wave().map(e => Math.hypot(e.mesh.position.x - a.x, e.mesh.position.z - a.z)).sort((x, y) => x - y);
                return d.length ? d[Math.floor(d.length / 2)] : Infinity;
            };
            let n = 0;
            for (; n < 30 * 200 && medianDist() > 26; n++) {
                stepSimulation(1 / 30, simElapsedTime);
                simElapsedTime += 1 / 30;
            }
            waveTimer = Math.max(30, keepTimer - n / 30);   // за 11,5 с в кадре следующая волна не начнётся
            const near = wave().filter(e => Math.hypot(e.mesh.position.x - DEF.x, e.mesh.position.z - DEF.z) < 60);
            window.__s06 = { w0: TR.center(near.length ? near : wave()), a0: TR.center(units) };
            return n / 30;
        });
        await take.page.clock.runFor(Math.round(marchSec * 1000));
        await take.eval(() => { window.__trailer.log.length = 0; });
        log(`марш волны 5 перемотан: ${marchSec.toFixed(1)} с`);
        await rec(take, 's06', 105, {
            before: ({ k }) => {
                const { w0, a0 } = window.__s06, e = TR.ease(k);
                // от волны медленно к линии обороны
                TR.gameCam(TR.lerp(w0.x, a0.x + (w0.x - a0.x) * 0.45, e), TR.lerp(w0.z, a0.z + (w0.z - a0.z) * 0.45, e), TR.lerp(46, 42, e));
            }
        });

        // --- s07: волна разбивается об оборону; камера над линией
        await rec(take, 's07', 240, {
            before: ({ k }) => {
                const { w0, a0 } = window.__s06, e = TR.ease(k);
                const mx = a0.x + (w0.x - a0.x) * 0.45, mz = a0.z + (w0.z - a0.z) * 0.45;
                TR.gameCam(TR.lerp(mx, a0.x + (w0.x - a0.x) * 0.2, e), TR.lerp(mz, a0.z + (w0.z - a0.z) * 0.2, e), TR.lerp(42, 38, e));
            }
        });

        // --- Между волнами: волны 6–9 не идут (таймер отложен), бой у линии затихает, строй возвращается
        //     на линию, затем вызывается волна 10 (Левиафан). Отставшие от волны 5 враги вдали от обороны
        //     (ушли захватывать точки сбора) убираются, чтобы не путаться в кадре с Левиафаном.
        const between = await take.eval((DEF) => {
            waveTimer = 99999;
            const near = () => enemies.filter(e => e.hp > 0 && Math.hypot(e.mesh.position.x - DEF.x, e.mesh.position.z - DEF.z) < 45);
            let n = 0;
            for (; n < 30 * 60 && near().length; n++) {
                stepSimulation(1 / 30, simElapsedTime); simElapsedTime += 1 / 30;
            }
            const stragglers = enemies.filter(e => e.hp > 0).length;
            enemies.forEach(e => { e.hp = 0; });
            stepSimulation(1 / 30, simElapsedTime); simElapsedTime += 1 / 30;
            return { sec: n / 30, stragglers, allies: units.filter(u => u.hp > 0).length };
        }, DEF);
        log(`после волны 5: бой затих через ${between.sec.toFixed(1)} с, убрано отставших ${between.stragglers}, союзников ${between.allies}`);
        // Волны 6–9 пропущены — за это время игрок достроил армию; строй снова на линии
        await take.eval((DEF) => {
            const e0 = energy;
            energy = 1e6;
            for (const b of ['standard', 'standard', 'tank', 'standard', 'scout', 'standard', 'standard', 'tank',
                'standard', 'standard', 'scout', 'tank', 'standard']) produceUnit(b);
            energy = e0 + 180;
            updateResourceUI();
            TR.order(units.filter(u => u.hp > 0), DEF.x, DEF.z);
        }, DEF);
        await take.advance(15);
        const boss0 = await take.eval(() => {
            waveNumber = 9;
            waveWarningGiven = true;      // без предупреждения «через 10 с»: волна идёт в кадре
            waveTimer = 10 / 30;          // волна 10 на 10-м кадре плана
            const c = findFreeCellNear(ENEMY_HQ_COL, ENEMY_HQ_ROW);   // сюда встанет первый в списке — Левиафан
            return gridToWorld(c.col, c.row);
        });
        log(`Левиафан появится в (${boss0.x.toFixed(1)}, ${boss0.z.toFixed(1)})`);

        // --- s08a: появление Левиафана; камера снизу вверх, потом отъезд. Видна только тревога игры.
        await take.staged(true);
        await take.hud(false, ['#tactical-alert']);
        await take.eval((b0) => { window.__boss0 = b0; }, boss0);
        await rec(take, 's08', 120, {
            before: ({ k }) => {
                const b = TR.boss();
                const bx = b ? b.mesh.position.x : __boss0.x, bz = b ? b.mesh.position.z : __boss0.z;
                // взгляд со стороны игрока (на северо-запад от босса), снизу вверх
                const d = 0.7071, e = TR.ease(k);
                const dist = TR.lerp(17, 23, e);
                TR.pose(bx - d * dist + 3, TR.lerp(1.2, 5.5, e), bz - d * dist - 3, bx, TR.lerp(0.8, 3.6, TR.ease(k * 1.4)), bz, 50);
            }
        });

        // Левиафан идёт к обороне ~2,5 мин. Когда он в 12 ед. от ближайшего юнита, игрок выделяет всю армию
        // и даёт фокус-атаку ПКМ по нему (TR.order по точке Левиафана → issueMoveOrderAtPoint → orderTarget).
        // Расчётный прогон замеряет: сколько тиков до этого момента (arrive), и через сколько тиков после приказа
        // пробит щит (shield) и Левиафан погиб (death).
        if (dry) {
            const r = await take.eval(() => {
                const b = TR.boss();
                waveTimer = 99999;
                let arrive = null, shield = null, death = null;
                for (let n = 0; n < 30 * 300; n++) {
                    stepSimulation(1 / 30, simElapsedTime); simElapsedTime += 1 / 30;
                    const d = Math.min(...units.filter(u => u.hp > 0).map(u => u.mesh.position.distanceTo(b.mesh.position)));
                    if (d <= 12) { arrive = n + 1; break; }
                }
                if (arrive === null) return { arrive };
                TR.order(units.filter(u => u.hp > 0), b.mesh.position.x, b.mesh.position.z, false, true);
                for (let m = 1; m < 30 * 120; m++) {
                    stepSimulation(1 / 30, simElapsedTime); simElapsedTime += 1 / 30;
                    if (shield === null && b.shield <= 0) shield = m;
                    if (b.hp <= 0) { death = m; break; }
                }
                return { arrive, shield, death, allies: units.filter(u => u.hp > 0).length, escort: enemies.filter(e => e.hp > 0).length };
            });
            Object.assign(plan, r);
            log(`расчёт: Левиафан у обороны через ${r.arrive} тиков; после приказа щит пробит через ${r.shield}, гибель через ${r.death}; союзников ${r.allies}, врагов осталось ${r.escort}`);
            return;
        }

        // --- s08b: Левиафан у линии, лазеры; игрок даёт фокус-атаку; щит пробит (тревога). Игровая камера с отъездом.
        // --- s08c: взрыв Левиафана крупно и тревога о победе.
        const B_LEN = 165, C_LEN = 105;
        if (!plan.arrive || !plan.death || plan.shield === null) throw new Error('Левиафан не погиб в расчётном прогоне');
        const ORDER_AT = Math.max(10, B_LEN - plan.shield - 26);     // пробитие щита — почти в конце s08b
        const cDeath = ORDER_AT + plan.death - B_LEN;                 // кадр гибели внутри s08c
        if (cDeath < 12 || cDeath > C_LEN - 50) throw new Error(`гибель Левиафана не попадает в s08c: кадр ${cDeath}`);
        const preB = plan.arrive - ORDER_AT;
        if (preB < 0) throw new Error(`Левиафан приходит слишком рано: preB = ${preB}`);
        await take.eval(() => { waveTimer = 99999; });
        await take.advance(preB / 30);
        await take.eval(() => { waveTimer = 45; updateWaveUI(); });   // в кадре — обычный отсчёт до следующей волны
        await take.staged(false);
        await take.hud(true);
        await take.eval(() => { const b = TR.boss(); window.__bossCam = { x: b.mesh.position.x, z: b.mesh.position.z }; });
        log(`s08b: приказ на кадре ${ORDER_AT}, гибель на кадре ${cDeath} плана s08c`);
        await rec(take, 's08', B_LEN, {
            onFrame: async (i) => {
                if (i === ORDER_AT) await take.eval(() => {
                    const b = TR.boss();
                    TR.order(units.filter(u => u.hp > 0), b.mesh.position.x, b.mesh.position.z, false, true);
                });
            },
            before: ({ k }) => {
                const b = TR.boss();
                if (b) { __bossCam.x += (b.mesh.position.x - __bossCam.x) * 0.08; __bossCam.z += (b.mesh.position.z - __bossCam.z) * 0.08; }
                TR.gameCam(__bossCam.x - 2, __bossCam.z - 1, TR.lerp(32, 58, TR.ease(k)));
            }
        });
        await take.staged(true);
        await take.hud(false, ['#tactical-alert']);
        await take.eval(() => {
            for (const u of units) u.selected = false;
            const b = TR.boss(); window.__bossEnd = { x: b.mesh.position.x, z: b.mesh.position.z };
        });
        await rec(take, 's08', C_LEN, {
            before: ({ k }) => {
                const b = TR.boss();
                if (b) { __bossEnd.x = b.mesh.position.x; __bossEnd.z = b.mesh.position.z; }
                // со стороны врага: Левиафан крупно, армия игрока за ним
                const e = TR.ease(k), dist = TR.lerp(13, 10, e);
                TR.pose(__bossEnd.x + 0.7071 * dist + 2, TR.lerp(5.5, 4.5, e), __bossEnd.z + 0.7071 * dist - 2, __bossEnd.x, 1.4, __bossEnd.z, 50);
            }
        });

        // --- s09: тишина после победы, рой возвращается к штабу, камера поднимается
        await take.staged(false);
        await take.hud(true);
        await take.eval(() => { for (const u of units) u.selected = false; window.__s09 = { x: __bossEnd.x, z: __bossEnd.z }; });
        await rec(take, 's09', 60, {
            onFrame: async (i) => {
                if (i === 6) await take.eval((p) => TR.order(units.filter(u => u.hp > 0), p.x, p.z, false, true), HQ_BACK);
            },
            before: ({ k }) => {
                const e = TR.ease(k);
                TR.gameCam(TR.lerp(__s09.x - 2, -106, e), TR.lerp(__s09.z - 2, -100, e), TR.lerp(46, 80, e));
            }
        });
    }
};
