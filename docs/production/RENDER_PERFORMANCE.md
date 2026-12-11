# 渲染效能調查紀錄

2026-09-27。起因：使用者問「網站效能還可以嗎？」，接著要求「根本優化解，不影響整體呈現，但可以提升效能」，並指定要看後處理。

本頁記錄這次探索過的全部方向，包括採用的、沒採用的，以及量測時踩到的坑，讓之後的效能工作不必重來一次。原始數據與比對圖在 [`exports/render-perf/`](../../exports/render-perf/README.md)。

## 結論摘要

- **瓶頸是 GPU 填充，主要來自 MSAA。** 在 Apple M3 加 Chrome（WebGL 經 ANGLE 轉成 Metal）上，MSAA 的成本大約和取樣數成正比：4 倍取樣約是單取樣的 3 倍。陰影更新、CPU 送繪製指令（1–2 ms）、draw call 數量都不是主因。
- **MSAA 的成本集中在特定物件**，不是整個畫面平均分攤。例如雨後天井的主模型約佔 58 ms、樹影午後的光線那組物件約佔 23 ms。
- **採用的只有「畫面不變」的部分**（見下一節），約一半的場景快 5–35%，最重的幾個場景幾乎沒改善。
- **SMAA 雖然快很多，但會讓比像素還細的細節斷裂**，所以不採用。使用者看過後決定「先這樣好了」：MSAA 2 倍、SMAA 都不當預設；個別場景的優化目前看起來還不需要，列為未來候選。

## 採用（PR：claude/render-perf）

| 改動 | 位置 | 畫面 | 效果 |
|---|---|---|---|
| 只有畫場景那一步做 MSAA：解析一次後再接 bloom 和輸出，後處理畫布改成單取樣 | `src/player/RenderPipeline.ts` 的 `SceneRenderPass`、`src/main.ts` 的 `updateAntialiasing()` | 相同。階光之間只有 0.07% 的像素差超過 16/255 | 向海的隧道 28→18、潮風商店街 34→28、雪光長廊 41→33、海邊小站 55→50 ms；雨後天井、階光之間、水光之間在誤差內 |
| 瀏覽器畫布改成 `antialias:false` | `src/main.ts` | 相同。composer 是先畫在另一張畫布上，這個抗鋸齒本來就用不到 | 省記憶體和一次解析 |
| 比較用的網址參數 `?aa=msaa2`、`?aa=smaa` | `parseAntialiasing()` | 預設不變 | 方便以後重新比較 |

原本的做法把 MSAA 開在 composer 兩張輪流使用的畫布上，所以 bloom 最後疊加光暈時，也是寫進多重取樣的半浮點畫布。改成只有場景做 MSAA 後，這部分的成本就不見了；但大部分的成本其實在場景本身的多重取樣，所以整體改善有限。

## 量過但沒採用

| 方向 | 量測結果 | 沒採用的原因 |
|---|---|---|
| 不做 MSAA，改用 SMAA，解析度 1.5 倍 | 每幀約省 50–65%（海邊小站 49→15、雨後天井 79→25 ms） | 比像素還細的細節斷裂：錦鯉鰭條變成斑點、階光之間的牆面裂縫變成鋸齒、細樹枝變成虛線 |
| SMAA 搭配原生 2 倍解析度 | 細節接近原樣；耗時和現行差不多，有的場景更慢（階光之間 84、雪落海窗 61、水光之間 106 ms） | 沒有變順 |
| MSAA 2 倍 | 大多數場景約省 30%（海邊小站 49→34、雨後天井 79→48 ms） | 邊緣稍微差一點；使用者決定維持現狀，只保留成網址參數 |
| 每個場景剛載入時自動量測，自動挑抗鋸齒方式和解析度 | 做成原型後可以正常運作 | 自動挑到的會是 SMAA 或較低解析度，都會改變畫面；而且量測時會短暫卡住畫面 |
| Bloom 內部解析度減半 | 沒有實作 | Bloom 的模糊核以內部像素計算，解析度減半會讓光暈範圍變成兩倍寬，改變畫面 |
| MSAA 畫布改用 8-bit 格式 | 和半浮點相比只差 3–12% | 不是頻寬問題；而且 bloom 需要超過 1 的 HDR 值 |
| 快取陰影貼圖（不每幀更新） | 關掉陰影更新約 0 ms | 沒有效益（潮風商店街本來就只在光向改變時更新） |
| 合併海邊小站的灰模方塊（draw call 577） | CPU 送指令只有 1–2 ms | 沒有效益；等上材質時再一起處理 |

## 正式站的其他觀察（下載面，這次沒有改）

- Caddy 對 JS 做了 gzip，但所有檔案都沒有 `Cache-Control`。檔名帶雜湊的資產可以設成長期快取。
- 首次載入的 JS 約 190 KB（gzip 後），其中 three.js 佔 160 KB。
- 主要的大檔案：階光之間模型 26 MB、光照 EXR 25 MB（這次沒在下載紀錄中看到，未確認是否有載入）、潮風商店街模型 23 MB、天井 9.7 MB、長鰭錦鯉 9.6 MB。改用 KTX2 或 WebP 壓縮貼圖可能縮小很多，但要重新匯出並比對畫質。

## 量測方法與踩過的坑

- **每幀耗時的量法**：連續呼叫 `composer.render()` 16–20 次，再用 `gl.readPixels` 讀一個像素強迫等 GPU 做完，用總時間算平均。取 3 輪的中位數。
- **WebGL timer query（`EXT_disjoint_timer_query_webgl2`）在 ANGLE/Metal 上的數字不可信**：每幀量到 150–450 ms，但實際畫面是順的。
- **不能只呼叫 `renderer.render()` 到離屏畫布再讀預設畫布**：ANGLE 可能不會等那張離屏畫布，會量到約 1 ms 的假數字。要量完整的 `composer.render()`。
- **requestAnimationFrame 的頻率不能當流暢度**：它不會等 GPU，而這台螢幕是 120Hz，同一個場景會量到 72–120 次不等。
- **測試瀏覽器是 DPR 1**：用 2400×1350 × 1 倍來模擬 1600×900 × 1.5 倍（一般 Retina 使用者的像素量）。agent-browser 不能直接設定 DPR。
- **兩個 worktree 同時開 vite dev server 會壞掉**：`.worktrees/*` 的 `node_modules` 是指向主工作區的連結，兩個伺服器同時寫依賴快取，會載入兩份 three.js，模型裡的物件型別判斷失敗（錯誤訊息是「樓梯間缺少主鏡頭」），畫面變黑或少影子。要比較兩個版本時，各自 `vite build --outDir <暫存>` 後用 `vite preview` 開。
- **開啟「減少動態效果」截圖時，主程式會暫停**，只在有操作時才重畫，可能截到還沒畫完的畫面。逐像素比對時不要開這個選項，或確認兩邊都已經畫完。
- **自動挑「差異最大的區塊」做比對**，會挑到會動的東西（魚、草），而不是抗鋸齒造成的差異。要比較細節時，先把動態停住，或手動指定區域。

## 未來候選（使用者：「可能可以考慮，但目前看起來都還好」）

1. 針對個別場景的重物件：雨後天井的主模型（MSAA 下約 58 ms）、樹影午後的光線層（約 23 ms）、水光之間（整體約 55–100 ms）。方向是找出在 MSAA 下特別貴的材質或半透明層，例如把體積光改成單取樣後再疊加。每個場景要個別研究，並比對畫面。
2. 下載面：`Cache-Control`、貼圖壓縮。
3. 在手機、Safari、Windows 上重量一次。MSAA 成本和取樣數成正比這件事可能只發生在 ANGLE/Metal，其他平台的結論可能不同。

---

## 2026-12-11：全站低視覺影響四階段優化（分支 `perf/zero-regression-pass`）

起因：使用者回報「使用起來電腦會有點蕩蕩的、卡頓不順」，並要求把所有在不大幅影響畫面下可做的優化列成計畫並分段實作。

### 實作清單（分段 commit，各自可單獨退回）

| 階段 | 改動 | 位置 |
|---|---|---|
| Phase 1（UI／排程） | 開啟房間選單時暫停背景 3D 渲染（關閉立即恢復）；快取氣泡容器尺寸避免 60 fps 強制排版；`.grain` 由 inline SVG `feTurbulence` 改為一次產生的 128² 靜態雜訊 PNG | `src/main.ts`、`src/ui/RoomBubbleMotion.ts`、`src/style.css` |
| Phase 2（CPU／GC） | 海窗 `PhotonMap` 零配置快路徑＋可分離高斯權重；鬼蝠魟／鯨鯊僅變形可見 LOD 並消除每幀向量配置；海邊小站 400 隻沙丁魚改空間分格查詢；雪落海窗 2048×1024 水珠貼圖快取與迴圈優化 | `src/shared/water/Optics.ts`、`src/places/oceanlight/PhotonMap.ts`、`src/creatures/manta/MantaModel.ts`、`src/creatures/whale-shark/index.ts`、`src/places/seabridge/Sardines.ts`、`src/places/snowwindow/Materials.ts` |
| Phase 3（GPU 除重工） | 海邊小站天空改遠平面深度＋`renderOrder=10` 恢復 early-Z、白天停用 `stationLamp` 6 面陰影；雨後天井右牆靜態 5×5 EXR 模糊改載入預計算、體積光開口外早退、陰影濾波常數方向與早退；水光之間水波斜率寫入 `uWaves` 空置 BA 通道（1 tap 取代 4 tap）、`jitter` 移出迴圈、焦散早退；樹影午後體積光窗外早退；潮風商店街合併重複 `arcadeFacadeTint` 並停止靜止幀無條件重算陰影 | `src/places/seabridge/index.ts`、`src/places/afterlight/*`、`src/systems/WaterSimulation.ts`、`src/places/waterlight/Environment.ts`、`src/places/leaflight/Lighting.ts`、`src/places/last-arcade/index.ts` |
| Phase 4A（`snowhall`） | 移除遠端小窗不必要的 `transmission: .32`（保留 `opacity: .18` 霧面玻璃），消除整場景每幀二次渲染 | `src/places/snowhall/Materials.ts` |
| Phase 4B（`afterlight`／`leaflight`） | `SceneRenderPass` 支援將註冊的柔和全螢幕體積光改於 MSAA 解析後單取樣疊加（保留直連 `renderer.render()` 工具相容性）；雨後天井鏡頭靜止時快取靜態建築深度預通道 | `src/player/RenderPipeline.ts`、`src/places/afterlight/Lighting.ts`、`src/places/leaflight/Lighting.ts` |
| Phase 4C（`snowwindow`） | 設定 `renderer.transmissionResolutionScale = 0.5`（離開房間還原），保留 `transmission: 1` 真實水珠折射同時將折射底圖像素量降為 1/4 | `src/places/snowwindow/index.ts` |
| Phase 4D（`stairlight`） | 3 盞 256² 反彈光陰影僅在光向改變時更新（2048² 主太陽光仍每幀即時跟隨鯊魚與紅繩） | `src/places/stairlight/WindowTransport.ts` |

### 本機實測結果（交替 A/B，`vite build` 靜態預覽，1600×900 視窗，固定 `14:00` 穩態，`readPixels` 同步 24–26 幀中位數）

| 場景 | 畫布像素 | 基準 `gpu.p50` | 優化 `gpu.p50` | GPU 改善 | 基準 `cpu.p50` | 優化 `cpu.p50` |
|---|---|---:|---:|---:|---:|---:|
| 水光之間 (`waterlight`) | 2400×1350 | 47.0 ms | 14.5 ms | **-69.2%** | 5.1 ms | 2.7 ms |
| 雪落海窗 (`snowwindow`) | 1600×900 | 34.1 ms | 20.8 ms | **-39.0%** | 15.4 ms | 10.7 ms |
| 雪光長廊 (`snowhall`) | 2400×1350 | 21.5 ms | 16.9 ms | **-21.4%** | 1.2 ms | 1.7 ms |
| 海光之室 (`oceanlight`) | 1600×900 | 16.5 ms | 13.1 ms | **-20.6%** | 7.1 ms | 3.7 ms |
| 階光之間 (`stairlight`) | 1600×900 | 13.5 ms | 10.8 ms | **-20.0%** | 1.3 ms | 0.9 ms |
| 雨後天井 (`afterlight`) | 2400×1350 | 27.3 ms | 22.2 ms | **-18.7%** | 4.8 ms | 4.0 ms |
| 潮風商店街 (`last-arcade`) | 1600×900 | 18.3 ms | 15.8 ms | **-13.7%** | 7.0 ms | 5.0 ms |
| 樹影午後 (`leaflight`) | 2400×1350 | 22.2 ms | 21.4 ms | **-3.6%** | 1.9 ms | 2.3 ms |
| 海邊小站 (`seabridge`) | 2400×1350 | 17.3 ms (p95 20.7) | 17.2 ms (p95 18.5) | p95 **-10.6%** | 3.5 ms (p95 7.1) | 2.7 ms (p95 4.6) |

- 選房選單暫停驗證（`afterlight`）：開啟 `#rooms-panel` 後 1.2 秒內背景 3D 繪製幀數增量為 `0`；關閉後 1 秒內恢復繪製 `29` 幀。
- 9 場景載入與前後視覺比對皆為 0 console／page／WebGL error。
- 狀態：**本機驗證與使用者預覽確認完成**（使用者於 2026-12-11 看過本機預覽後確認「目前蠻好的，可以發 PR 與 merge push」，已透過 PR #30 合併至 `main` `ba2feab`；尚未驗證手機／Safari／Windows 實機與正式部署結果）。量測踩坑補充：切勿在未等過渡完成時點擊 `[data-moment="noon"]`（自 `14:00` 觸發 5.7 秒跨夜時間旅行，會混入 23:00 夜燈與 PMREM 重建）。

---

## 2026-12-11（第二輪）：`crossing` 效能優化＋EXR 無損壓縮與 GLB 內嵌貼圖 WebP 化（分支 `perf/crossing-and-assets`）

起因：第一輪合併後使用者詢問下一步優化空間，並核准執行高 CP 值、幾乎零畫質影響的兩大方向：① 新併入的 `crossing` 場景除重工；② 大型 EXR／GLB 資產壓縮（不動 `afterlight` Studio 雜湊鎖定資產與任何幾何緩衝）。

### 實作清單（分段 commit）

| 項目 | 改動 | 位置 |
|---|---|---|
| `crossing` GPU／CPU 除重工 | 天空球改遠平面深度（`pos.xyww`、`LessEqualDepth`、`renderOrder=10`）恢復硬體 early-Z；4096² 主太陽光陰影改靜態快取（僅在光向變化時重繪，沙丁魚不投影、鯨鯊在 14–30 m 陰影視錐外）；海面 shader 加船尾浪範圍早退（跳過 4× `fbm`）、距離權重為 0 的法線／閃光層早退與常數旋轉矩陣；`Life.ts` 消除每步 ~5,000+ 個 `Vector3` 配置；`whale-shark/revision2.ts` 改僅變形可見 LOD 並補 `onBeforeRender` 追趕；PMREM 更新非空貼圖時不再觸發 `needsUpdate` 重編 shader | `src/places/crossing/index.ts`、`src/places/crossing/Sea.ts`、`src/places/crossing/Life.ts`、`src/creatures/whale-shark/revision2.ts` |
| EXR 100% 無損 ZIP 壓縮 | 將未壓縮（`NO_COMPRESSION`）的 OpenEXR 光照貼圖轉為標準 16-scanline `ZIP_COMPRESSION`（並以 Three.js `EXRLoader.parse()` 逐位元驗證 0 差異）；保留 `afterlight/room-indirect.exr` 不動以維持 Studio 基準雜湊 | `public/textures/stairlight-rear/room-indirect.exr`、`public/textures/stairlight/room-indirect.exr`、`public/textures/leaflight/room-indirect.exr` |
| GLB 內嵌 PNG 轉 `EXT_texture_webp` | 以 `cwebp` 將 GLB 內嵌 PNG 轉為 glTF 2.0 `EXT_texture_webp`：normal 與 metallic-roughness 採 100% 無損（`-lossless -z 9`），albedo 採高品質 WebP（`-q 95 -m 6`）；所有幾何與 accessor 位元組完全不動。同步更新 `stairlight*.metadata.json` SHA-256，因 `stairlight.glb` 降至 9.43 MB（低於 Cloudflare Workers 25 MiB 上限），將其自 `public/.assetsignore`、`wrangler.jsonc` `run_worker_first` 與 `worker/index.ts` `BIG_FILES` 移除改由靜態資產直接提供 | `public/models/stairlight-rear.glb`、`public/models/stairlight.glb`、`public/models/last-arcade.glb`、`public/models/stairlight*.metadata.json`、`public/.assetsignore`、`wrangler.jsonc`、`worker/index.ts` |

### 資產體積與本機實測結果（1600×900 視窗，Chrome 本機靜態預覽，0 console／page／WebGL error）

#### 資產體積縮減（合計 124.97 MB → 52.80 MB，共省 72.17 MB／-57.7%）

| 檔案 | 壓縮前 | 壓縮後 | 降幅 | 性質 |
|---|---:|---:|---:|---|
| `public/models/stairlight-rear.glb` | 24.84 MB | 9.24 MB | **-62.8%** | normal/roughness 無損 WebP，albedo q95 WebP |
| `public/textures/stairlight-rear/room-indirect.exr` | 24.03 MB | 8.55 MB | **-64.4%** | OpenEXR ZIP，100% 位元一致無損 |
| `public/models/stairlight.glb` | 28.48 MB | 9.43 MB | **-66.9%** | normal/roughness 無損 WebP，albedo q95 WebP（低於 Workers 25 MiB 上限） |
| `public/textures/stairlight/room-indirect.exr` | 24.03 MB | 8.82 MB | **-63.3%** | OpenEXR ZIP，100% 位元一致無損 |
| `public/models/last-arcade.glb` | 22.08 MB | 16.03 MB | **-27.4%** | 57 張內嵌貼圖（data 無損／albedo q95 WebP），幾何位元不動 |
| `public/textures/leaflight/room-indirect.exr` | 1.51 MB | 0.73 MB | **-51.3%** | OpenEXR ZIP，100% 位元一致無損 |

#### 瀏覽器 A/B 實測（本機靜態伺服器 4175 vs 4176，1600×900）

- **`crossing`（穩態 14:00）**：`gpu.p50` `12.9 → 11.4 ms`（**-11.6%**），`cpu.p50` `3.5 → 3.2 ms`、`cpu.p95` `7.5 → 5.6 ms`（**-25.3%**）；畫面、4K 椅面陰影、天空積雲、船尾白浪與魚群／鯨鯊皆與基準一致。
- **`stairlight`（預設後窗）**：即使在本機零延遲網路下，就緒時間 `readyMs` `2044 → 1068 ms`（**-47.7%**，首幀 `1939 → 965 ms`），傳輸總量 `51.25 → 18.66 MB`（**-63.6%**）；側窗 `?window=side` 亦正常載入（`readyMs 1047 ms`，`19.13 MB`）。
- **`last-arcade`**：`last-arcade.glb` 傳輸 `23.15 → 16.81 MB`（**-27.4%**），`readyMs` `817 → 782 ms`，57 張 WebP 貼圖全數正確顯示。
- **`leaflight`**：ZIP 壓縮 `room-indirect.exr`（`770 KB`）正常解碼渲染（`readyMs 379 ms`）。
- 狀態：**本機驗證與使用者預覽確認完成**（`npm run check:project`、`npm run build`、`crossing-layout`／`crossing-life`／`last-arcade` 測試與 Chrome A/B 實測均通過；使用者於 2026-12-11 預覽後確認「目前應該 ok 幫我上傳重新部署」；實機行動端／Safari／Windows 驗證另行追蹤）。
