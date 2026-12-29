"use strict";
/* studio.js —— 在线制图工作台核心：3D 建模 / 三视图出图 / STL / BOQ / 物理。
   与桌面 Python 管线（ai-revit-refactored）同源公式，跨端锚点见自检面板。 */

/* ---------- 场景模型：parts = [{id,mark,center:[x,y,z]mm, size:[w,d,h]mm, material, color}] ---------- */
let parts = [];
let selPart = 0;
let scene3d = null;

const DEMO_SCENE = {  // mecha_room 简化代表件（与 examples/mecha_room.scene.json 同源样式）
  parts: [
    { id: "W-A", mark: "墙A", center: [400, 0, 2000], size: [800, 200, 4000], material: "MU10-brick", color: [0.72, 0.70, 0.66] },
    { id: "W-B", mark: "墙B", center: [3750, 0, 2000], size: [1500, 200, 4000], material: "MU10-brick", color: [0.72, 0.70, 0.66] },
    { id: "W-C", mark: "墙C", center: [4500, 2100, 2000], size: [200, 4000, 4000], material: "MU10-brick", color: [0.74, 0.72, 0.68] },
    { id: "D-01", mark: "门洞板", center: [2250, 0, 1050], size: [900, 120, 2100], material: "STEEL", color: [0.45, 0.55, 0.70] },
    { id: "N-01", mark: "设备台", center: [2000, 1800, 400], size: [1200, 800, 800], material: "PLA", color: [0.80, 0.60, 0.35] },
  ],
};

function loadScene(obj) {
  parts = JSON.parse(JSON.stringify(obj.parts || obj.nodes ? (obj.parts || []) : []));
  if (obj.parts) parts = JSON.parse(JSON.stringify(obj.parts));
  selPart = 0;
  refreshAll();
}

function loadSceneFile(file) {
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const j = JSON.parse(rd.result);
      if (j.parts) { loadScene(j); document.getElementById("sceneInfo").textContent = "已载入 " + file.name; }
      else if (j.nodes) {   // ai-revit scene.json 兼容：box prim 转 parts
        const ps = j.nodes.filter(n => n.prim && n.prim.type === "box").map((n, i) => ({
          id: n.id || ("P" + i), mark: n.mark || n.id || ("P" + i),
          center: n.prim.center, size: n.prim.size,
          material: n.material || "PLA", color: n.color || [0.7, 0.7, 0.7] }));
        loadScene({ parts: ps });
        document.getElementById("sceneInfo").textContent = "scene.json 转译 " + ps.length + " 件";
      } else alert("JSON 需含 parts[] 或 nodes[]（ai-revit scene 格式）");
    } catch (e) { alert("解析失败: " + e.message); }
  };
  rd.readAsText(file);
}

/* ---------- three.js 3D 视口 ---------- */
function init3D() {
  const holder = document.getElementById("vp3d");
  if (!window.THREE) { holder.innerHTML = "<div style='color:#c00;padding:20px'>three.js CDN 未加载（需联网）</div>"; return; }
  const w = holder.clientWidth || 900, h = 420;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(w, h);
  holder.innerHTML = ""; holder.appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xf4f5f7);
  const camera = new THREE.PerspectiveCamera(45, w / h, 1, 100000);
  camera.position.set(6500, 5200, 7500); camera.lookAt(2200, 0, 1600);
  scene.add(new THREE.AmbientLight(0xffffff, 0.65));
  const dl = new THREE.DirectionalLight(0xffffff, 0.7); dl.position.set(1, 2, 1.5); scene.add(dl);
  const grid = new THREE.GridHelper(12000, 24, 0xb8bec8, 0xdfe3e9);
  grid.position.set(2200, 0, 2000); scene.add(grid);
  scene3d = { renderer, scene, camera, meshes: [], explode: 0 };
  bindOrbit(renderer, camera, scene);
  rebuild3D();
  (function loop(){ requestAnimationFrame(loop);
    if (scene3d.dirty) { rebuild3D(); scene3d.dirty = false; }
    renderer.render(scene, camera); })();
}

function bindOrbit(renderer, camera, scene) {   // 极简轨道：左键旋转 / 滚轮缩放 / 右键平移
  const el = renderer.domElement; let down = 0, px = 0, py = 0;
  const target = new THREE.Vector3(2200, 1200, 1500);
  let radius = 9500, theta = 0.75, phi = 1.02;
  function place() {
    camera.position.set(
      target.x + radius * Math.sin(phi) * Math.cos(theta),
      target.y + radius * Math.cos(phi),
      target.z + radius * Math.sin(phi) * Math.sin(theta));
    camera.lookAt(target);
  }
  place();
  el.addEventListener("contextmenu", e => e.preventDefault());
  el.addEventListener("mousedown", e => { down = e.button; px = e.clientX; py = e.clientY; });
  window.addEventListener("mouseup", () => down = -1);
  el.addEventListener("mousemove", e => {
    if (down < 0) return;
    const dx = e.clientX - px, dy = e.clientY - py; px = e.clientX; py = e.clientY;
    if (down === 0) { theta -= dx * 0.006; phi = Math.max(0.08, Math.min(1.5, phi - dy * 0.005)); }
    else if (down === 2) { target.x -= dx * 4 * Math.cos(theta); target.z -= dx * 4 * Math.sin(theta); target.y += dy * 4; }
    place();
  });
  el.addEventListener("wheel", e => { e.preventDefault(); radius = Math.max(1200, radius * (1 + e.deltaY * 0.001)); place(); }, { passive: false });
}

function rebuild3D() {
  if (!scene3d) return;
  const s = scene3d.scene;
  for (const m of scene3d.meshes) { s.remove(m); m.geometry.dispose(); }
  scene3d.meshes = [];
  const c0 = [2200, 1000, 2000];
  parts.forEach((p, i) => {
    const g = new THREE.BoxGeometry(p.size[0], p.size[2], p.size[1]);
    const col = p.color || [0.7, 0.7, 0.7];
    const mat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(col[0], col[1], col[2]),
      emissive: i === selPart ? new THREE.Color(0.35, 0.15, 0.0) : new THREE.Color(0, 0, 0) });
    const mesh = new THREE.Mesh(g, mat);
    const ex = scene3d.explode;
    mesh.position.set(p.center[0] + (p.center[0]-c0[0])*ex, p.center[1] + (p.center[1]-c0[1])*ex, p.center[2] + (p.center[2]-c0[2])*ex);
    mesh.userData = { idx: i };
    mesh.onBeforeRender = () => {};
    s.add(mesh); scene3d.meshes.push(mesh);
  });
  // 点击拾取
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  scene3d.renderer.domElement.onclick = e => {
    const r = scene3d.renderer.domElement.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mouse, scene3d.camera);
    const hit = ray.intersectObjects(scene3d.meshes)[0];
    if (hit) { selPart = hit.object.userData.idx; refreshParts(); rebuild3D(); showPartDims(); }
  };
}

function showPartDims() {
  const p = parts[selPart];
  if (!p) return;
  const V = p.size[0] * p.size[1] * p.size[2] / 1e9;
  document.getElementById("selInfo").innerHTML =
    "选中 <b>" + p.mark + "</b> · " + p.size.map(Math.round).join("×") + " mm · 体积 <b>" + V.toFixed(3) + " m³</b> · 材质 " + p.material;
}

/* ---------- 三视图 + 尺寸标注 → SVG / DXF ---------- */
const VIEWS = [
  { name: "正立面（X-Z）", ax: 0, ay: 2 },   // 投影平面取 x,z
  { name: "俯视图（X-Y）", ax: 0, ay: 1 },
  { name: "侧立面（Y-Z）", ax: 1, ay: 2 },
];

function projRect(p, ax, ay) {
  const x0 = p.center[ax] - p.size[ax] / 2, x1 = p.center[ax] + p.size[ax] / 2;
  const y0 = p.center[ay] - p.size[ay] / 2, y1 = p.center[ay] + p.size[ay] / 2;
  return [x0, y0, x1, y1];
}
function bboxAll(ax, ay) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const p of parts) { const [x0, y0, x1, y1] = projRect(p, ax, ay);
    a = Math.min(a, x0); b = Math.min(b, y0); c = Math.max(c, x1); d = Math.max(d, y1); }
  return [a, b, c, d];
}

function buildDrawSVG() {
  if (!parts.length) return "";
  const vw = 2400, vh = 900, pad = 110, cellW = (vw - 2 * pad) / 3;
  let out = '<svg xmlns="http://www.w3.org/2000/svg" width="' + vw + '" height="' + vh + '" viewBox="0 0 ' + vw + ' ' + vh + '"><rect width="100%" height="100%" fill="#fff"/>';
  out += '<g stroke="#000" fill="none" stroke-width="2"><rect x="20" y="20" width="' + (vw - 40) + '" height="' + (vh - 40) + '"/>' +
    '<rect x="' + (vw - 320) + '" y="' + (vh - 120) + '" width="300" height="100"/>' +
    '<line x1="' + (vw - 320) + '" y1="' + (vh - 87) + '" x2="' + (vw - 20) + '" y2="' + (vh - 87) + '"/>' +
    '<line x1="' + (vw - 200) + '" y1="' + (vh - 120) + '" x2="' + (vw - 200) + '" y2="' + (vh - 20) + '"/></g>';
  out += '<g font-family="sans-serif" font-size="26" fill="#000"><text x="' + (vw - 312) + '" y="' + (vh - 93) + '">QW 制图工作台</text>' +
    '<text x="' + (vw - 192) + '" y="' + (vh - 93) + '">A3 比例1:' + Math.max(1, Math.round(bboxAll(0, 2)[2] / 700)) + '</text>' +
    '<text x="' + (vw - 312) + '" y="' + (vh - 60) + '">构件 ' + parts.length + ' 件</text><text x="' + (vw - 192) + '" y="' + (vh - 60) + '">' + new Date().toISOString().slice(0, 10) + '</text></g>';
  VIEWS.forEach((V, vi) => {
    const [a, b, c, d] = bboxAll(V.ax, V.ay);
    const sc = Math.min((cellW - 140) / (c - a || 1), (vh - 320) / (d - b || 1));
    const ox = pad + vi * cellW + 60, oy = vh - 170;
    out += '<g transform="translate(' + ox + ',' + oy + ') scale(' + sc + ',' + (-sc) + ')">';
    // 按 ay 远→近排序画（遮挡序），近者填充白底复描边
    const order = parts.map((p, i) => [p.center[V.ay], i]).sort((x, y) => y[0] - x[0]);
    for (const [, i] of order) {
      const p = parts[i], [x0, y0, x1, y1] = projRect(p, V.ax, V.ay);
      const col = p.color || [0.7, 0.7, 0.7];
      out += '<rect x="' + x0 + '" y="' + y0 + '" width="' + (x1 - x0) + '" height="' + (y1 - y0) +
        '" fill="rgb(' + col.map(v => Math.round(v * 255)).join(",") + ')" stroke="#000" stroke-width="' + (2 / sc) + '"/>';
    }
    out += "</g>";
    // 总尺寸线（底 + 右）
    const [a2, b2, c2, d2] = [a, b, c, d];
    const px = v => ox + (v - a2) * sc, py = v => oy - (v - b2) * sc;
    out += '<g stroke="#c0392b" fill="#c0392b" font-family="sans-serif" font-size="20">';
    out += '<line x1="' + px(a2) + '" y1="' + (oy + 26) + '" x2="' + px(c2) + '" y2="' + (oy + 26) + '"/>';
    out += '<text x="' + ((px(a2) + px(c2)) / 2 - 40) + '" y="' + (oy + 50) + '">' + Math.round(c2 - a2) + '</text>';
    out += '<line x1="' + (ox - 26) + '" y1="' + py(b2) + '" x2="' + (ox - 26) + '" y2="' + py(d2) + '"/>';
    out += '<text x="' + (ox - 86) + '" y="' + ((py(b2) + py(d2)) / 2) + '">' + Math.round(d2 - b2) + '</text></g>';
    out += '<text x="' + (ox - 30) + '" y="' + (oy + 92) + '" font-family="sans-serif" font-size="24">' + V.name + ' · ' + parts.length + ' 件</text>';
  });
  out += "</svg>";
  return out;
}

/* DXF R12（与桌面 drawing.py 同思路：LINE+TEXT，手算标注） */
function buildDrawDXF() {
  if (!parts.length) return "";
  const L = [];
  const put = (c, v) => L.push(c, String(v));
  const line = (x1, y1, x2, y2) => { put(0, "LINE"); put(8, "DIM"); put(10, x1); put(20, y1); put(11, x2); put(21, y2); };
  const text = (x, y, s, h) => { put(0, "TEXT"); put(8, "TEXT"); put(10, x); put(20, y); put(40, h || 30); put(1, s); };
  VIEWS.forEach((V, vi) => {
    const [a, b, c, d] = bboxAll(V.ax, V.ay);
    const ox = vi * (c - a + 800);
    for (const p of parts) {
      const [x0, y0, x1, y1] = projRect(p, V.ax, V.ay);
      line(ox + x0, y0, ox + x1, y0); line(ox + x1, y0, ox + x1, y1);
      line(ox + x1, y1, ox + x0, y1); line(ox + x0, y1, ox + x0, y0);
      text(ox + (x0 + x1) / 2 - 60, (y0 + y1) / 2, p.mark, 40);
    }
    line(ox + a, b - 160, ox + c, b - 160); text(ox + (a + c) / 2 - 60, b - 240, String(Math.round(c - a)), 50);
  });
  const out = ["0", "SECTION", "2", "ENTITIES", ...L, "0", "ENDSEC", "0", "EOF"].join("\n");
  return out;
}

/* ---------- STL 二进制导出（逐件 12 三角） ---------- */
function buildSTL() {
  const nTri = parts.length * 12, buf = new ArrayBuffer(84 + nTri * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, nTri, true);
  let o = 84;
  const F = [ // 面法线+4角点（mm, Y-up→Z-up 与 three 视口一致）
    [[0,0,-1],[0,0,0],[1,0,0],[1,1,0],[0,1,0]], [[0,0,1],[1,0,1],[0,0,1],[0,1,1],[1,1,1]],
    [[0,-1,0],[0,0,1],[1,0,1],[1,0,0],[0,0,0]], [[0,1,0],[1,1,1],[0,1,1],[0,1,0],[1,1,0]],
    [[-1,0,0],[0,0,1],[0,1,1],[0,1,0],[0,0,0]], [[1,0,0],[1,1,1],[1,0,1],[1,0,0],[1,1,0]],
  ];
  for (const p of parts) {
    const lo = p.center.map((c, i) => c - p.size[i] / 2), hi = p.center.map((c, i) => c + p.size[i] / 2);
    for (const [n, ...cs] of F) {
      const pts = cs.map(ci => [lo[0] + (hi[0]-lo[0])*ci[0], lo[1] + (hi[1]-lo[1])*ci[2], lo[2] + (hi[2]-lo[2])*ci[1]]);
      const tri = [pts[0], pts[1], pts[2], pts[0], pts[2], pts[3]];
      for (let t = 0; t < 2; t++) {
        const a = tri[t*3], b2 = tri[t*3+1], c2 = tri[t*3+2];
        const nx = n[0], ny = n[2], nz = -n[1];   // 法线同步换轴
        dv.setFloat32(o, nx); dv.setFloat32(o+4, ny); dv.setFloat32(o+8, nz);
        let q = o + 12;
        for (const v of [a, b2, c2]) { dv.setFloat32(q, v[0]); dv.setFloat32(q+4, v[1]); dv.setFloat32(q+8, v[2]); q += 12; }
        dv.setUint16(q, 0); o += 50;
      }
    }
  }
  return new Blob([buf], { type: "application/octet-stream" });
}

/* ---------- BOQ + 成本（QuantityTakeoff/cost.py 同源：Σv×密度，面积×单价） ---------- */
const DENS = { "MU10-brick": 1900, PLA: 1240, PETG: 1270, ABS: 1050, AL6061: 2700, STEEL: 7850 };
const PRICE = { "MU10-brick": 520, PLA: 180, PETG: 200, ABS: 190, AL6061: 42000, STEEL: 8600 }; // 元/m³ 占位典型价（报告注明询价为准）
function buildBOQ() {
  const rows = parts.map(p => {
    const v = p.size[0] * p.size[1] * p.size[2] / 1e9;
    const s = 2 * ((p.size[0]*p.size[1] + p.size[1]*p.size[2] + p.size[0]*p.size[2]) / 1e6);
    const d = DENS[p.material] || 1000;
    return { id: p.mark, material: p.material, vol_m3: +v.toFixed(4), area_m2: +s.toFixed(3),
             mass_kg: +(v * d).toFixed(2), cost_CNY: +((v) * (PRICE[p.material] || 0)).toFixed(0) };
  });
  const tot = rows.reduce((t, r) => ({ vol_m3: t.vol_m3 + r.vol_m3, mass_kg: +(t.mass_kg + r.mass_kg).toFixed(2),
                                       cost_CNY: t.cost_CNY + r.cost_CNY }), { vol_m3: 0, mass_kg: 0, cost_CNY: 0 });
  return { rows, total: { vol_m3: +tot.vol_m3.toFixed(4), mass_kg: tot.mass_kg, cost_CNY: tot.cost_CNY } };
}

/* ---------- 下载工具 ---------- */
function dl(name, data, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: type || "text/plain" }));
  a.download = name; a.click();
}
