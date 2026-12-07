// Дубль «юниты» — план s05: Дрон (щит [E]), Разведчик (форсаж [Q]), Танк (осада [R]), по 2 с крупным планом.
// Постановка: интерфейс скрыт, три юнита идут каждый своим приказом по открытому полю Каньона;
// способность включается той же triggerAbilityForSelected, что и по горячей клавише.

module.exports = {
    shots: ['s05'],
    options: { map: 'canyon', mapSeed: '11' },
    async run(take, { rec }) {
        await take.staged(true);
        await take.hud(false);
        await take.eval(() => {
            TR.clear();
            TR.removeAllies();
            const mk = (type, col, row) => { createUnit(col, row, type); return units[units.length - 1]; };
            // Открытое поле к югу от штаба: ряды 23, 25 и 31 свободны от стен на всю ширину
            window.cast = {
                drone: mk('standard', 6, 23),
                scout: mk('scout', 4, 25),
                tank: mk('tank', 6, 31)
            };
            window.go = (u, col, row) => { const t = TR.cell(col, row); TR.order([u], t.x, t.z); };
            go(cast.drone, 22, 23);
            go(cast.tank, 22, 31);
            window.ability = (u, type) => {
                for (const x of units) x.selected = (x === u);
                triggerAbilityForSelected(type);
                for (const x of units) x.selected = false;
            };
            // Камера сбоку-спереди юнита, плавно следует за ним
            window.follow = (u, k, side, h, dist, fov) => {
                const p = u.mesh.position;
                const c = p;   // без запаздывания: на форсаже Разведчик иначе уходит из кадра
                TR.pose(c.x + dist * 0.55, h, c.z + side * dist * 0.85, c.x + 0.6, 0.6, c.z, fov);
            };
        });
        await take.advance(1.5);
        // Дрон: на 15-м кадре — щит
        await rec(take, 's05', 60, {
            onFrame: async (i) => {
                if (i === 15) await take.eval(() => ability(cast.drone, 'shield'));
                if (i === 45) await take.eval(() => go(cast.scout, 50, 25));
            },
            before: ({ k }) => follow(cast.drone, k, 1, TR.lerp(1.6, 1.9, k), 4.2, 45)
        });
        // Разведчик: форсаж в начале плана, шлейф двигателей
        await rec(take, 's05', 60, {
            onFrame: async (i) => { if (i === 6) await take.eval(() => ability(cast.scout, 'overdrive')); },
            before: ({ k }) => follow(cast.scout, k, 1, TR.lerp(1.5, 1.8, k), TR.lerp(3.6, 5.2, k), 45)
        });
        // Танк: въезжает и разворачивается в осадный режим
        await rec(take, 's05', 60, {
            onFrame: async (i) => { if (i === 22) await take.eval(() => ability(cast.tank, 'siege')); },
            before: ({ k }) => follow(cast.tank, k, 1, TR.lerp(2.6, 3.2, k), TR.lerp(6.5, 7.5, k), 45)
        });
        await take.staged(false);
        await take.hud(true);
    }
};
