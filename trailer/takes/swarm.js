// Дубль «рой» — планы s01 (хук) и s02 (подъём камеры). Постановка, интерфейс скрыт.
// 60 дронов игрока получают приказ ПКМ за стенку (Каньон, сид 11, клетки 21–23 × 18–21);
// поле потока ведёт их двумя потоками вокруг стенки. Камера — своя, игровая восстанавливается после дубля.

module.exports = {
    shots: ['s01', 's02'],
    options: { map: 'canyon', mapSeed: '11' },
    async run(take, { rec, log }) {
        await take.staged(true);
        await take.hud(false);
        await take.eval(() => {
            TR.clear();
            TR.removeAllies();
            window.swarm = [];
            // Плотный рой: 6 рядов по 10 дронов с шагом 1.4 к западу от стенки
            const sp = 1.4;
            for (let i = 0; i < 60; i++) {
                const r = Math.floor(i / 10), c = i % 10;
                createUnit(13, 19, 'standard');
                const u = units[units.length - 1];
                u.mesh.position.set(-80 + c * sp + (r % 2) * sp / 2, 0.75, -51.6 + r * sp * 0.87);
                swarm.push(u);
            }
            const tgt = TR.cell(40, 20);
            TR.order(swarm, tgt.x, tgt.z);
        });
        // Подход к стенке не снимаем: план начинается, когда голова роя у её угла
        await take.advance(4.0);

        // s01: камера над роем у северо-восточного угла стенки, медленный проезд вдоль потока
        await rec(take, 's01', 90, {
            before: ({ k }) => {
                const e = TR.ease(k);
                TR.pose(TR.lerp(-23, -19, e), TR.lerp(9.5, 8.5, e), TR.lerp(-50, -46, e),
                    TR.lerp(-40, -36, e), 0, TR.lerp(-56, -54, e), 50);
            }
        });

        // s02: плавный подъём до вида сверху, рой течёт дальше к цели
        await take.eval(() => {
            window.__s02 = {
                pos: TR.curve([[-19, 8.5, -46], [-15, 22, -38], [-8, 60, -28], [0, 105, -14]]),
                look: TR.curve([[-36, 0, -54], [-30, 0, -52], [-18, 0, -48], [-8, 0, -44]])
            };
        });
        await rec(take, 's02', 150, {
            before: ({ k }) => TR.flyCurves(__s02.pos, __s02.look, TR.ease(k), 50)
        });
        await take.staged(false);
        await take.hud(true);
    }
};
