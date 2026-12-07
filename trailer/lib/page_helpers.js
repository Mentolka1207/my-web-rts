// trailer/lib/page_helpers.js — помощники съёмки внутри страницы игры (window.TR).
// Подключается скриптом съёмки после старта матча; код игры не меняет, только вызывает её функции.
(function () {
    const T = window.__trailer;
    const TR = window.TR = {};

    TR.clamp01 = (x) => Math.max(0, Math.min(1, x));
    // Плавный разгон и торможение
    TR.ease = (x) => { x = TR.clamp01(x); return 0.5 - 0.5 * Math.cos(Math.PI * x); };
    TR.lerp = (a, b, k) => a + (b - a) * k;

    // Тихое поле боя: волны отложены, стартовые враги убраны (как clearBattlefield в e2e/fixtures.js)
    TR.clear = () => {
        waveTimer = 99999;
        enemies.forEach(e => { e.hp = 0; });
        stepSimulation(1 / 30, simElapsedTime);
        simElapsedTime += 1 / 30;
    };

    // Убрать всех юнитов игрока (постановка)
    TR.removeAllies = () => {
        units.forEach(u => { u.hp = 0; });
        stepSimulation(1 / 30, simElapsedTime);
        simElapsedTime += 1 / 30;
    };

    // Поставить n юнитов типа type вокруг клетки (col, row) — та же createUnit, что у производства
    TR.spawn = (type, n, col, row) => {
        const made = [];
        for (let i = 0; i < n; i++) {
            const c = findFreeCellNear(col, row);
            // findFreeCellNear ищет по клеткам; в одну клетку 4×4 ставим до 4 юнитов со сдвигом
            createUnit(c.col, c.row, type);
            made.push(units[units.length - 1]);
        }
        return made;
    };

    TR.cell = (col, row) => gridToWorld(col, row);

    // Игровая камера: точка обзора и зум (как у игрока)
    TR.gameCam = (x, z, zoom) => {
        camPivot.set(x, 0, z);
        if (zoom) camZoomDist = zoom;
    };

    // Своя поза камеры для постановки (applyCameraTransform подменена в harness.staged)
    TR.pose = (px, py, pz, lx, ly, lz, fov) => {
        if (fov && camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
        camera.position.set(px, py, pz);
        camera.lookAt(lx, ly, lz);
    };

    // Сплайн камеры: points — [[x,y,z], ...]; at(k) — позиция по параметру 0..1
    TR.curve = (points) => new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], p[1], p[2])), false, 'centripetal');
    const _v = new THREE.Vector3(), _w = new THREE.Vector3();
    TR.flyCurves = (posCurve, lookCurve, k, fov) => {
        posCurve.getPoint(k, _v);
        lookCurve.getPoint(k, _w);
        TR.pose(_v.x, _v.y, _v.z, _w.x, _w.y, _w.z, fov);
    };

    // Центр группы юнитов
    TR.center = (list) => {
        const alive = list.filter(u => u.hp > 0);
        if (!alive.length) return null;
        let x = 0, z = 0;
        for (const u of alive) { x += u.mesh.position.x; z += u.mesh.position.z; }
        return { x: x / alive.length, z: z / alive.length };
    };

    // Приказ ПКМ группе в точку мира: как orderSelectedTo в e2e/fixtures.js — камера игрока наводится
    // на точку, клик в центр экрана, затем камера постановки возвращается на место.
    TR.order = (list, x, z, attack = false, keepSelected = false) => {
        const realApply = T.origApply || applyCameraTransform;
        const saved = { p: camera.position.clone(), q: camera.quaternion.clone(), fov: camera.fov, pivot: camPivot.clone(), zoom: camZoomDist };
        for (const u of units) u.selected = list.includes(u);
        if (T.origFov) { camera.fov = T.origFov; camera.updateProjectionMatrix(); }
        camPivot.set(x, 0, z);
        realApply();
        camera.updateMatrixWorld(true);
        const v = new THREE.Vector3(x, 0, z).project(camera);
        issueMoveOrderAtPoint((v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight, attack);
        camPivot.copy(saved.pivot);
        camZoomDist = saved.zoom;
        camera.position.copy(saved.p);
        camera.quaternion.copy(saved.q);
        if (camera.fov !== saved.fov) { camera.fov = saved.fov; camera.updateProjectionMatrix(); }
        camera.updateMatrixWorld(true);
        if (!keepSelected) for (const u of units) u.selected = false;
    };

    TR.boss = () => enemies.find(e => e.type === 'boss' && e.hp > 0) || null;
})();
