/* S1 可拿取物品的拿取（Pick_）與手持（Hold_）動作設計。
   物品座標都用物品自己的座標系（和場景裡的物件一樣：原點在底部中心）。
   握點 g、手指方向 f、掌心方向 palm（從掌心指向被握的東西）、手肘方向 pole（相對肩膀，角色座標）。
   每個角色的實際姿勢由 rig.js 用 IK 依身材解出；per 角色的微調寫在 TUNE。 */
import * as THREE from 'three';

const yawQ = d => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), d * Math.PI / 180);
/* item axes -> model axes: local x -> a, local y -> b (a, b orthonormal) */
const basisQ = (a, b) => { const x = new THREE.Vector3(...a).normalize(), y = new THREE.Vector3(...b).normalize(); y.sub(x.clone().multiplyScalar(y.dot(x))).normalize(); const z = new THREE.Vector3().crossVectors(x, y); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
const D = (y, z) => { const l = Math.hypot(y, z); return [0, y / l, z / l]; };

export const ITEMS = {
  /* 加熱器：0.88 x 0.79 x 0.95 m 的箱子，+x 面是出風口，上面有一根沿 z 的提把。雙手抱在身前，出風口朝前。 */
  heater: { proxy: 'heater', size: [0.878, 0.788, 0.946], dur: 1.6, grab: 0.72,
    grips: { R: { g: [-0.3, 0.28, 0.473], f: [1, -0.25, 0], palm: [0, 0, -1] }, L: { g: [-0.3, 0.28, -0.473], f: [1, -0.25, 0], palm: [0, 0, 1] } },
    hold: { q: yawQ(-90), y: 0.52, back: 0.439, gap: 0.03, body: { bend: -0.06, head: 0.12 }, pole: { R: [-1, -0.45, -0.35], L: [1, -0.45, -0.35] }, curl: 0.55 },
    reach: { q: yawQ(-90), y: 0.02, z: 0.64, body: { drop: 0.5, back: 0.14, bend: 0.7, head: 0.25 }, pole: { R: [-1, -0.3, -0.1], L: [1, -0.3, -0.1] } } },
  /* 鏟子：1.7 m，直立；桿身是物品的 y 軸，鏟面在下。右手握桿身，提在身側，鏟面朝前下方。 */
  shovel: { proxy: 'shovel', size: [0.168, 1.695, 0.238], dur: 1.25, grab: 0.5, hands: ['R'],
    grips: { R: { g: [0, 0.95, 0], f: [1, 0, 0], palm: [0, 0, 1] } },
    hold: { q: basisQ([0, -0.907, -0.42], D(0.42, -0.91)), hand: [-0.235, 0.80, 0.07], body: { head: 0.05 }, pole: { R: [-0.25, 0, -1] }, curl: 0.9 },
    reach: { q: yawQ(0), pos: [-0.16, 0.02, 0.44], body: { bend: 0.12, head: 0.15 }, pole: { R: [-1, -0.6, -0.4] } } },
  /* 撬棍：1.4 m，直立；彎鉤在上。右手握住，提在身側，接近水平，底端朝前、彎鉤朝後。 */
  crowbar: { proxy: 'crowbar', size: [0.31, 1.4, 0.422], dur: 1.35, grab: 0.55, hands: ['R'],
    grips: { R: { g: [0, 0.85, 0], f: [1, 0, 0], palm: [0, 0, 1] } },
    hold: { q: basisQ([0, -0.98, -0.2], D(0.2, -0.98)), hand: [-0.235, 0.8, 0.08], body: { head: 0.04 }, pole: { R: [-0.25, 0, -1] }, curl: 0.9 },
    reach: { q: yawQ(0), pos: [-0.15, 0.02, 0.36], body: { drop: 0.04, back: 0.03, bend: 0.3, head: 0.3 }, pole: { R: [-1, -0.6, -0.4] } } },
  /* 毛毯：折好的 0.6 x 0.16 x 0.42 m，放在 0.5 m 高的架上。雙手從兩側夾起，拿起後改成托在胸前。 */
  blanket: { proxy: 'blanket', size: [0.6, 0.16, 0.42], dur: 1.3, grab: 0.55,
    grips: { R: { g: [-0.17, 0, 0.02], f: [0, 0, 1], palm: [0, 1, 0] }, L: { g: [0.17, 0, 0.02], f: [0, 0, 1], palm: [0, 1, 0] } },
    reachGrips: { R: { g: [-0.3, 0.07, -0.02], f: [0, -0.3, 1], palm: [1, 0, 0] }, L: { g: [0.3, 0.07, -0.02], f: [0, -0.3, 1], palm: [-1, 0, 0] } },
    hold: { q: yawQ(0), y: 0.98, back: 0.21, gap: 0.02, body: { head: 0.1 }, pole: { R: [-0.6, -1, -0.5], L: [0.6, -1, -0.5] }, curl: 0.35 },
    reach: { q: yawQ(0), y: 0.5, z: 0.36, body: { drop: 0.16, back: 0.08, bend: 0.62, head: 0.3 }, pole: { R: [-0.8, -0.6, -0.4], L: [0.8, -0.6, -0.4] } } },
};

/* per-character adjustments, filled in after looking at each pose */
export const TUNE = {
  stark: {}, stanlee: {}, gwen: {},
};
