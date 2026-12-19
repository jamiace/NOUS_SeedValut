/* S1 可拿取物品的拿取（Pick_）與手持（Hold_）動作設計。
   物品座標都用物品自己的座標系（和場景裡的物件一樣：原點在底部中心）。
   伸手位置的高度是相對角色腳底：角色站在哪一層地板（雪地 0、工棚地板 0.094）就跟著抬高（world.js Avatar.y），所以物品和腳在同一平面時是 0。
   握點 g、手指方向 f、掌心方向 palm（從掌心指向被握的東西）、手肘方向 pole（相對肩膀，角色座標）。
   每個角色的實際姿勢由 rig.js 用 IK 依身材解出；per 角色的微調寫在 TUNE。 */
import * as THREE from 'three';

const yawQ = d => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), d * Math.PI / 180);
/* item axes -> model axes: local x -> a, local y -> b (a, b orthonormal) */
const basisQ = (a, b) => { const x = new THREE.Vector3(...a).normalize(), y = new THREE.Vector3(...b).normalize(); y.sub(x.clone().multiplyScalar(y.dot(x))).normalize(); const z = new THREE.Vector3().crossVectors(x, y); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
const D = (y, z) => { const l = Math.hypot(y, z); return [0, y / l, z / l]; };

export const ITEMS = {
  /* 加熱器（tools/props 的 heater.glb）：0.82 x 0.79 x 0.95 m，+x 面是出風口，上面有一根沿 z 的提把，機身兩側在 z = ±0.43。雙手抱在身前，出風口朝前。 */
  heater: { proxy: 'heater', size: [0.822, 0.794, 0.946], dur: 1.6, grab: 0.72,
    grips: { R: { g: [-0.3, 0.4, 0.445], f: [1, -0.25, 0], palm: [0, 0, -1] }, L: { g: [-0.3, 0.4, -0.445], f: [1, -0.25, 0], palm: [0, 0, 1] } },
    hold: { q: yawQ(-90), y: 0.52, back: 0.43, gap: 0.03, body: { bend: -0.06, head: 0.12 }, pole: { R: [-1, -0.45, -0.35], L: [1, -0.45, -0.35] }, curl: 0.55 },
    reach: { q: yawQ(-90), y: 0, z: 0.6, body: { drop: 0.65, back: 0.14, bend: 0.62, head: 0.05 }, pole: { R: [-1, -0.3, -0.1], L: [1, -0.3, -0.1] } } },
  /* 鏟子（rusted_spade_01）：1.1 m，直立，鏟尖插進地面 8 cm；桿身是物品的 y 軸（0.37–0.92 m），頂端是 D 形握把。右手握桿身，提在身側，鏟面朝前下方。 */
  shovel: { proxy: 'shovel', size: [0.168, 1.101, 0.046], dur: 1.25, grab: 0.5, hands: ['R'],
    grips: { R: { g: [0, 0.62, -0.007], f: [1, 0, 0], palm: [0, 0, 1] } },
    hold: { q: basisQ([0, -0.907, -0.42], D(0.42, -0.91)), hand: [-0.235, 0.80, 0.07], body: { head: 0.05 }, pole: { R: [-0.25, 0, -1] }, curl: 0.9 },
    reach: { q: yawQ(0), pos: [-0.18, 0.02, 0.34], body: { drop: 0.22, back: 0.06, bend: 0.62, head: 0.3 }, pole: { R: [-1, -0.6, -0.4] } } },
  /* 撬棍（crowbar_01）：0.72 m，平躺在工棚地板上；長軸是物品的 x 軸，+x 端是彎鉤，桿身中心在 y 0.027、z -0.04。
     蹲下用右手從上面抓住中段，起身後垂在身側，彎鉤端朝前下方。 */
  crowbar: { proxy: 'crowbar', size: [0.722, 0.053, 0.166], dur: 1.45, grab: 0.65, hands: ['R'],
    grips: { R: { g: [-0.1, 0.027, -0.04], f: [0, 0, 1], palm: [0, -1, 0] } },
    reachGrips: { R: { g: [-0.1, 0.027, -0.04], f: [0, -0.3, -1], palm: [0, -1, 0] } },
    hold: { q: basisQ([0, -0.45, 0.89], [-1, 0, 0]), hand: [-0.235, 0.78, 0.06], body: { head: 0.04 }, pole: { R: [-0.25, 0, -1] }, curl: 0.95 },
    reach: { q: yawQ(-90), pos: [-0.14, 0, 0.4], body: { drop: 0.71, back: 0.06, bend: 1.35, head: 0.4 }, pole: { R: [-1, -0.5, -0.2] } } },
  /* 毛毯（tools/props 的 blanket.glb）：折好的 0.58 x 0.14 x 0.42 m，放在工棚地板上。蹲下雙手從兩側夾起，拿起後改成托在胸前。 */
  blanket: { proxy: 'blanket', size: [0.58, 0.141, 0.42], dur: 1.3, grab: 0.55,
    grips: { R: { g: [-0.17, 0, 0.02], f: [0, 0, 1], palm: [0, 1, 0] }, L: { g: [0.17, 0, 0.02], f: [0, 0, 1], palm: [0, 1, 0] } },
    reachGrips: { R: { g: [-0.29, 0.065, -0.02], f: [0, -0.3, 1], palm: [1, 0, 0] }, L: { g: [0.29, 0.065, -0.02], f: [0, -0.3, 1], palm: [-1, 0, 0] } },
    hold: { q: yawQ(0), y: 0.98, back: 0.21, gap: 0.02, body: { head: 0.1 }, pole: { R: [-0.6, -1, -0.5], L: [0.6, -1, -0.5] }, curl: 0.35 },
    reach: { q: yawQ(0), y: 0, z: 0.36, body: { drop: 0.71, back: 0.04, bend: 1.25, head: 0.35 }, pole: { R: [-0.8, -0.6, -0.4], L: [0.8, -0.6, -0.4] } } },
  /* 電池（S1 版本 C，main.js 程序產生）：0.26 x 0.30 x 0.18 m 的電池組，放在地上（和腳同一平面）。
     蹲下雙手從左右兩側夾住，起身後端在腰前，掌心朝內、手指朝前。 */
  battery: { proxy: 'battery', size: [0.26, 0.3, 0.18], dur: 1.2, grab: 0.5,
    grips: { R: { g: [-0.13, 0.17, 0.01], f: [0, -0.15, 1], palm: [1, 0, 0] }, L: { g: [0.13, 0.17, 0.01], f: [0, -0.15, 1], palm: [-1, 0, 0] } },
    reachGrips: { R: { g: [-0.13, 0.15, 0], f: [0, -0.4, 1], palm: [1, 0, 0] }, L: { g: [0.13, 0.15, 0], f: [0, -0.4, 1], palm: [-1, 0, 0] } },
    hold: { q: yawQ(0), y: 0.82, back: 0.1, gap: 0.03, body: { head: 0.1 }, pole: { R: [-0.7, -1, -0.4], L: [0.7, -1, -0.4] }, curl: 0.45 },
    reach: { q: yawQ(0), y: 0, z: 0.36, body: { drop: 0.62, back: 0.04, bend: 1.25, head: 0.35 }, pole: { R: [-0.8, -0.6, -0.4], L: [0.8, -0.6, -0.4] } } },
};
/* 平躺的鏟子（工棚的鋼板地上，main.js 讓它躺平、鏟面朝下、厚 0.046 m）：像撬棍一樣蹲下用右手從上面抓桿身，起身後和直立的鏟子一樣提在身側。
   設計姿勢：桿身橫在身前（物品 y 軸朝角色左方 +x，鏟尖在右），右手抓在 0.62 m 處；main.js 撿的時候讓角色轉成這個朝向。 */
ITEMS.shovel_flat = { ...ITEMS.shovel, dur: 1.45, grab: 0.65,
  reachGrips: { R: { g: [0, 0.62, -0.007], f: [-1, 0, 0.3], palm: [0, 0, 1] } },
  reach: { q: basisQ([0, 0, -1], [1, 0, 0]), /* item z down, as main.js lays it (Rx +90°) */ pos: [-0.82, 0.023, 0.38], body: { drop: 0.71, back: 0.06, bend: 1.35, head: 0.4 }, pole: { R: [-1, -0.5, -0.2] } } };

/* per-character adjustments, filled in after looking at each pose */
export const TUNE = {
  stark: {}, stanlee: {},
  /* Gwen 手臂較短：每樣東西都要彎得更深才碰得到 */
  gwen: { crowbar: { reach: { body: { drop: 0.77, back: 0.02, bend: 1.3, head: 0.4 } } }, shovel: { reach: { body: { drop: 0.26, back: 0.04, bend: 0.82, head: 0.35 } } },
    heater: { reach: { body: { drop: 0.69, back: 0.1, bend: 0.8, head: 0.05 } } }, blanket: { reach: { body: { drop: 0.77, back: 0.02, bend: 1.3, head: 0.35 } } }, battery: { reach: { body: { drop: 0.68, back: 0.02, bend: 1.3, head: 0.15 } } }, shovel_flat: { reach: { body: { drop: 0.77, back: 0.02, bend: 1.3, head: 0.4 } } } }, /* 地上的東西比工棚地板版本低 0.095，蹲深 0.09（drop）；電池：頭低一點就好，不然脖子折太多 */
};
