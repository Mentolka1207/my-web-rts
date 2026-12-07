// Финальный кадр — план s10 (55–60 с): знак icons/icon.svg (вектор), слово «Tabhold», «Play in browser», адрес.
// Всё внутри безопасной зоны TikTok: x 120–960, y 240–1260 пикселей кадра 1080×1920
// (в CSS-пикселях окна 540×960 — x 60–480, y 120–630). Логотип проявляется за 0,5 с, дальше кадр неподвижен.
// Шрифт — 'Segoe UI' из --font-sans игры (design/tokens.css:47): он есть на машине рендера (Windows),
// поэтому итог не зависит от того, во что развернётся system-ui.

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { ROOT } = require('../lib/harness');
const { shotById } = require('../lib/timeline');

const FONT = "'Segoe UI'";
// Безопасная зона в CSS-пикселях окна 540×960 (кадр 1080×1920 при deviceScaleFactor 2)
const SAFE = { left: 60, right: 480, top: 120, bottom: 630 };

function html(svg, showSafe) {
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html, body { margin: 0; width: 540px; height: 960px; background: #0b0d19; overflow: hidden; }
#card { position: absolute; left: 0; right: 0; top: 150px; display: flex; flex-direction: column; align-items: center;
        font-family: ${FONT}; opacity: 0; }
#mark { width: 200px; height: 200px; }
#mark svg { width: 100%; height: 100%; display: block; }
#word { margin-top: 22px; font-size: 68px; line-height: 76px; font-weight: 700; color: #00ffcc; letter-spacing: 0.5px; }
#cta { margin-top: 30px; font-size: 28px; line-height: 36px; font-weight: 600; color: #ffffff; }
#url { margin-top: 10px; font-size: 22px; line-height: 30px; font-weight: 400; color: #e2e8f0; }
#safe { position: absolute; left: ${SAFE.left}px; top: ${SAFE.top}px; width: ${SAFE.right - SAFE.left}px; height: ${SAFE.bottom - SAFE.top}px;
        outline: 1px solid #ff4444; display: ${showSafe ? 'block' : 'none'}; }
</style></head><body>
<div id="card"><div id="mark">${svg}</div><div id="word">Tabhold</div><div id="cta">Play in browser</div><div id="url">mentolka1207.github.io/my-web-rts</div></div>
<div id="safe"></div>
</body></html>`;
}

async function open(dpr, showSafe = false) {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 540, height: 960 }, deviceScaleFactor: dpr });
    const svg = fs.readFileSync(path.join(ROOT, 'icons', 'icon.svg'), 'utf8').replace(/<\?xml[^>]*>/, '');
    await page.setContent(html(svg, showSafe));
    await page.evaluate(() => document.fonts.ready);
    return { browser, page };
}

// Проверка: все элементы внутри безопасной зоны и шрифт действительно Segoe UI
async function check(page) {
    return page.evaluate((SAFE) => {
        const out = [];
        for (const id of ['mark', 'word', 'cta', 'url']) {
            const el = document.getElementById(id);
            let r = el.getBoundingClientRect();
            if (id !== 'mark') { const range = document.createRange(); range.selectNodeContents(el); r = range.getBoundingClientRect(); }
            const inside = r.left >= SAFE.left && r.right <= SAFE.right && r.top >= SAFE.top && r.bottom <= SAFE.bottom;
            out.push({ id, left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), inside });
        }
        return { boxes: out, font: document.fonts.check(`16px 'Segoe UI'`) };
    }, SAFE);
}

module.exports = {
    shots: ['s10'],
    endcard: true,
    check,
    open,
    async run({ framePath, dpr, only, sample, cursors }) {
        const shot = shotById('s10');
        const { browser, page } = await open(dpr);
        try {
            const c = await check(page);
            console.log('  финальный кадр:', JSON.stringify(c));
            if (!c.boxes.every(b => b.inside)) throw new Error('элемент финального кадра вне безопасной зоны');
            for (let i = 0; i < shot.frames; i++) {
                const g = shot.start + i;
                // Проявление 0,5 с (15 кадров) с плавным разгоном, дальше неподвижно
                const k = Math.min(1, i / 15);
                const opacity = 0.5 - 0.5 * Math.cos(Math.PI * k);
                await page.evaluate((o) => { document.getElementById('card').style.opacity = String(o); }, opacity);
                if ((!only || only.has('s10')) && g % sample === 0) await page.screenshot({ path: framePath(g) });
            }
            cursors.s10 = shot.frames;
        } finally {
            await browser.close();
        }
    }
};
