// trailer/lib/timeline.js — раскадровка трейлера (30 кадров/с, всего 1800 кадров = 60,0 с).
// Порядок и длины — из trailer/BRIEF.md, раздел «Раскадровка».

const FPS = 30;
const SHOTS = [
    { id: 's01', sec: 3, name: 'Хук: рой у стены' },
    { id: 's02', sec: 5, name: 'Рой течёт, камера поднимается' },
    { id: 's03', sec: 6, name: 'Оборона у штаба' },
    { id: 's04', sec: 6, name: 'Пауза перед волной' },
    { id: 's05', sec: 6, name: 'Дрон, Разведчик, Танк' },
    { id: 's06', sec: 6, name: 'Волна идёт к обороне' },
    { id: 's07', sec: 8, name: 'Волна разбивается' },
    { id: 's08', sec: 13, name: 'Левиафан' },
    { id: 's09', sec: 2, name: 'Возвращение к штабу' },
    { id: 's10', sec: 5, name: 'Финальный кадр' }
];

let start = 0;
const TIMELINE = SHOTS.map(s => {
    const shot = { ...s, start, frames: Math.round(s.sec * FPS) };
    start += shot.frames;
    return shot;
});
const TOTAL_FRAMES = start;
if (TOTAL_FRAMES !== 60 * FPS) throw new Error(`таймлайн ${TOTAL_FRAMES} кадров, а нужно ${60 * FPS}`);

const shotById = (id) => {
    const s = TIMELINE.find(x => x.id === id);
    if (!s) throw new Error(`нет плана ${id}`);
    return s;
};

module.exports = { TIMELINE, TOTAL_FRAMES, FPS, shotById };
