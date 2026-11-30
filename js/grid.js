// =============================================================================
// js/grid.js — Логика сетки карты, препятствий и преобразования координат
// =============================================================================

const grid = Array(GRID_SIZE).fill(null).map(() => Array(GRID_SIZE).fill(0));

// Внешние стены
for (let i = 0; i < GRID_SIZE; i++) {
    grid[0][i] = 1; 
    grid[GRID_SIZE - 1][i] = 1;
    grid[i][0] = 1; 
    grid[i][GRID_SIZE - 1] = 1;
}

// Случайные внутренние препятствия (детерминированная генерация по сиду)
for (let i = 0; i < 25; i++) {
    const rx = (typeof rtsPRNG !== 'undefined') ? rtsPRNG.int(1, GRID_SIZE - 2) : Math.floor(Math.random() * (GRID_SIZE - 2)) + 1;
    const rz = (typeof rtsPRNG !== 'undefined') ? rtsPRNG.int(1, GRID_SIZE - 2) : Math.floor(Math.random() * (GRID_SIZE - 2)) + 1;
    if ((rx > 4 || rz > 4) && (rx < GRID_SIZE - 5 || rz < GRID_SIZE - 5) && grid[rz][rx] === 0) {
        grid[rz][rx] = 1;
    }
}

// Очистка клеток вокруг стратегических точек сбора ресурсов
RESOURCE_NODE_COORDS.forEach(pt => {
    for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
            const r = pt.row + dr, c = pt.col + dc;
            if (r > 0 && r < GRID_SIZE - 1 && c > 0 && c < GRID_SIZE - 1) {
                grid[r][c] = 0;
            }
        }
    }
});

// Клетки штабов непроходимы для поиска пути
grid[HQ_ROW][HQ_COL] = 1;
grid[ENEMY_HQ_ROW][ENEMY_HQ_COL] = 1;

// Преобразование координат: Мир -> Сетка
function worldToGrid(x, z) {
    const halfMap = MAP_WORLD_SIZE * 0.5;
    return {
        col: Math.floor((x + halfMap) / CELL_SIZE),
        row: Math.floor((z + halfMap) / CELL_SIZE)
    };
}

// Преобразование координат: Сетка -> Мир (центр клетки)
function gridToWorld(col, row) {
    const halfMap = MAP_WORLD_SIZE * 0.5;
    const halfCell = CELL_SIZE * 0.5;
    return {
        x: col * CELL_SIZE - halfMap + halfCell,
        z: row * CELL_SIZE - halfMap + halfCell
    };
}

// -----------------------------------------------------------------------------
// Кэш прямой видимости. Результат луча зависит только от клеток начала и конца и от стен
// сетки, поэтому при неизменной сетке его можно переиспользовать: юнит на марше пересекает
// клетку примерно раз в секунду, а луч до цели проверяет на каждом тике (30 Гц).
// ВАЖНО: любой код, который меняет стены в grid, должен вызвать invalidateLineOfSightCache()
// (это уже делают applyMapToGrid и invalidateFlowFieldCache).
// -----------------------------------------------------------------------------
let losGridRevision = 1;
function invalidateLineOfSightCache() {
    losGridRevision++;
}

const LOS_CACHE_SIZE = 4096; // степень двойки: индекс слота берётся маской
const _losStartCol = new Int32Array(LOS_CACHE_SIZE);
const _losStartRow = new Int32Array(LOS_CACHE_SIZE);
const _losEndCol = new Int32Array(LOS_CACHE_SIZE);
const _losEndRow = new Int32Array(LOS_CACHE_SIZE);
const _losRevision = new Int32Array(LOS_CACHE_SIZE); // 0 = пустой слот (ревизии начинаются с 1)
const _losVisible = new Uint8Array(LOS_CACHE_SIZE);

// Проверка прямой видимости между двумя точками мира (Bresenham raycast по сетке).
// Клетки считаются той же формулой, что и в worldToGrid, но без создания объектов
function hasLineOfSight(x0, z0, x1, z1) {
    const halfMap = MAP_WORLD_SIZE * 0.5;
    const startCol = Math.floor((x0 + halfMap) / CELL_SIZE);
    const startRow = Math.floor((z0 + halfMap) / CELL_SIZE);
    const endCol = Math.floor((x1 + halfMap) / CELL_SIZE);
    const endRow = Math.floor((z1 + halfMap) / CELL_SIZE);

    const slot = (Math.imul(startCol, 73856093) ^ Math.imul(startRow, 19349663) ^
                  Math.imul(endCol, 83492791) ^ Math.imul(endRow, 50331653)) & (LOS_CACHE_SIZE - 1);
    if (_losRevision[slot] === losGridRevision &&
        _losStartCol[slot] === startCol && _losStartRow[slot] === startRow &&
        _losEndCol[slot] === endCol && _losEndRow[slot] === endRow) {
        return _losVisible[slot] === 1;
    }

    const visible = traceLineOfSight(startCol, startRow, endCol, endRow);
    _losStartCol[slot] = startCol;
    _losStartRow[slot] = startRow;
    _losEndCol[slot] = endCol;
    _losEndRow[slot] = endRow;
    _losRevision[slot] = losGridRevision;
    _losVisible[slot] = visible ? 1 : 0;
    return visible;
}

// Сам луч по клеткам сетки (без кэша)
function traceLineOfSight(startCol, startRow, c1, r1) {
    let c0 = startCol, r0 = startRow;

    const dc = Math.abs(c1 - c0);
    const dr = Math.abs(r1 - r0);
    const sc = c0 < c1 ? 1 : -1;
    const sr = r0 < r1 ? 1 : -1;
    let err = dc - dr;

    while (true) {
        if (c0 >= 0 && c0 < GRID_SIZE && r0 >= 0 && r0 < GRID_SIZE) {
            // Промежуточные препятствия блокируют луч (стартовая и конечная точки не считаются блокировкой)
            if ((c0 !== startCol || r0 !== startRow) && (c0 !== c1 || r0 !== r1)) {
                if (grid[r0][c0] === 1) return false;
            }
        }
        if (c0 === c1 && r0 === r1) break;
        const e2 = 2 * err;
        if (e2 > -dr) {
            err -= dr;
            c0 += sc;
        }
        if (e2 < dc) {
            err += dc;
            r0 += sr;
        }
    }
    return true;
}

// Поиск направления обхода стены к цели (выбирается ближайшая проходимая соседняя ячейка)
function findBypassDirection(fromX, fromZ, targetX, targetZ, outVec) {
    // Формулы worldToGrid / gridToWorld без промежуточных объектов (горячий путь ИИ и FSM)
    const halfMap = MAP_WORLD_SIZE * 0.5;
    const halfCell = CELL_SIZE * 0.5;
    const gCol = Math.floor((fromX + halfMap) / CELL_SIZE);
    const gRow = Math.floor((fromZ + halfMap) / CELL_SIZE);
    let bestDistSq = Infinity;
    let bestX = targetX;
    let bestZ = targetZ;
    let found = false;

    for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
            if (dc === 0 && dr === 0) continue;
            const nr = gRow + dr;
            const nc = gCol + dc;
            if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE && grid[nr][nc] === 0) {
                const wx = nc * CELL_SIZE - halfMap + halfCell;
                const wz = nr * CELL_SIZE - halfMap + halfCell;
                const dSq = (wx - targetX) * (wx - targetX) + (wz - targetZ) * (wz - targetZ);
                if (dSq < bestDistSq) {
                    bestDistSq = dSq;
                    bestX = wx;
                    bestZ = wz;
                    found = true;
                }
            }
        }
    }

    if (found) {
        outVec.set(bestX - fromX, 0, bestZ - fromZ).normalize();
    } else {
        outVec.set(targetX - fromX, 0, targetZ - fromZ).normalize();
    }
}

