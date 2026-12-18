# 角色拿取動作（S1 物品）

三個角色（stark、stanlee、gwen）的骨架各不相同，所以動作不是手 K 的，而是用同一套動作設計，依各角色的骨架與身材用 IK 解出來，再烘焙進角色 GLB。

| 檔案 | 內容 |
|---|---|
| `items.js` | 四樣物品（加熱器、鏟子、撬棍、毛毯）的握點、手持位置、伸手時的身體姿勢；`TUNE` 放個別角色的微調 |
| `rig.js` | 三個角色的骨頭對照、IK（手、腳）、手掌方向、握拳 |
| `lab.js` / `lab.html` | 動作實驗室：預覽任一角色、物品、時間點的姿勢；輸出烘焙資料 |
| `write.mjs` | 把烘焙資料寫進 GLB（會先移除舊的 `Pick_` / `Hold_`，可重複執行） |

每樣物品產生兩段動作：

- `Pick_<物品>`：整個身體的拿取動作（伸手、握住、拿起），播一次。`extras` 裡有物品在每一格的位置、手握住的時間點，以及拿好之後物品相對右手骨頭的位置。
- `Hold_<物品>`：只有手臂的手持姿勢。遊戲裡拿著東西時，不管身體在走、跑或待機，手臂都套用這個姿勢（`world.js` 的 `Avatar.pickUp` / `itemPose`）。

## 重新產生

1. `node tools/preview.js`，瀏覽器開 `http://localhost:8090/lab/lab.html`。
2. 在主控台：`await lab.render('gwen', 'heater', 1.6, 'side')` 會回傳預覽圖（data URL）；`await lab.bake('gwen')` 回傳烘焙資料，存成 `anim_gwen.json`。
3. 用原始（沒有 `Pick_` 動作的）GLB 寫入：
   ```
   GT_MODULES=<裝了 @gltf-transform/core 和 @gltf-transform/extensions 的 node_modules> \
     node tools/charanim/write.mjs build/chars_orig/gwen.glb anim_gwen.json build/chars_out/gwen.glb
   ```
4. 把 `build/chars_out/*.glb` 上傳到 R2 的 `site/assets/chars/`。

`build/chars_orig/` 是加動作前、從線上抓下來的原始角色檔。
