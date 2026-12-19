# S1 物品模型（tools/props）

`build.mjs` 產生遊戲 S1 的四個可拿取物品，輸出到 `assets/props/<名稱>.glb`（部署到 R2 的 `site/assets/props/`，和角色模型一樣不放進 git）：

| 檔案 | 內容 | 大小 |
| --- | --- | --- |
| `crowbar.glb` | Poly Haven「Crowbar 01」，放大 1.3 倍，平躺在地上（長軸 +x，+x 端是彎鉤） | 0.72 m 長 |
| `shovel.glb` | Poly Haven「Rusted Spade 01」，實際尺寸，直立，鏟尖插進地面 8 cm | 1.1 m 高 |
| `blanket.glb` | 程式產生的四折毛毯（帶狀中心線的距離場 → surface nets → 簡化），布料是 Poly Haven「Curly Teddy Checkered」，加上 sheen | 0.58 × 0.14 × 0.42 m |
| `heater.glb` | 程式組出的工地暖風機：鏽紅烤漆機殼（Rusty Painted Metal）、紋鋼板頂蓋（Metal Plate）、出風格柵與發熱管、背面風扇護網、橡膠握套提把、控制面板 | 0.82 × 0.79 × 0.95 m |

每個物品的原點都在底部中心，和遊戲裡的物品群組（`world.pivot`）一樣。遊戲在 S1 載入時把舊的低面數物件藏起來，換成這些模型（`world.js` 的 `loadProp`）。

## 下載素材（全部 CC0，https://polyhaven.com）

用 `https://api.polyhaven.com/files/<id>` 查檔案網址（Python 的 urllib 會被擋，用 curl），從 `dl.polyhaven.org` 下載 1k 版本，放成：

```
<素材資料夾>/crowbar1k/crowbar_01_1k.gltf（連同 .bin 和 textures/）
<素材資料夾>/spade/rusted_spade_01_1k.gltf（連同 .bin 和 textures/）
<素材資料夾>/blanket/{diff,nor_gl,arm}.jpg          ← curly_teddy_checkered
<素材資料夾>/heater/rusty_painted_metal_{diff,nor_gl,arm}.jpg
<素材資料夾>/heater/metal_plate_{diff,nor_gl,arm}.jpg
```

## 產生

```
npm i --prefix <某個資料夾> @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer three
GT_MODULES=<某個資料夾>/node_modules node tools/props/build.mjs <素材資料夾> build/props
```

## 烘焙光照（和場景一致）

場景的光照是使用者提供的 Unity 烘焙好的光照圖，物品沒有在裡面，所以另外烘：

1. `node tools/preview.js` 開著，把剛產生的模型放進 `build/asset_cache/assets/props/`
2. `node tools/props/capture_light.js build/props/light_S1.json 32`：在遊戲裡（S1，單人）擷取每個物品起始位置的光照
   - 量出物品底下真正的地面高度（工棚地板是 0.095 m，不是 0）
   - 物品外框八個角各拍一張立方體環境圖（場景照遊戲畫面的線性亮度），轉成 L2 球諧
   - 烘焙用燈（group 04，遊戲裡不畫，但它們的直射光在光照圖裡）每個探針看不看得到
   - 地板的光照圖值，用來校正燈的強度
3. `GT_MODULES=… node tools/props/bake_light.mjs build/props/light_S1.json build/props build/props_baked`：
   每個頂點烘進「照度 + 自我遮蔽」（屬性 `_BAKED`），含燈的直射光和物品自己的陰影；燈的強度比例由四個地板點用最小平方法解出（目前 3.44，四點誤差都在 10% 左右）
4. 部署 `build/props_baked/*.glb` 到 `site/assets/props/`

遊戲裡物品在起始位置時用烘焙的光照，被拿起或移開後漸變成和角色一樣的即時環境光（仍乘上遮蔽）。物品的起始位置或場景光照改了就要重烘。

預覽：`node tools/preview.js`，開 `http://localhost:8090/lab/props.html`，主控台 `await props.shot('heater', [1, 0.8, 1.2], 1)`。

換了模型的形狀之後，要回 `tools/charanim/items.js` 調整握點和姿勢，重新烘焙角色動作（見 `tools/charanim/README.md`）；動作實驗室會直接載入這些模型。
