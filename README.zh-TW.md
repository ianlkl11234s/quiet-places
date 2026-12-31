# 靜隅 Quiet Places

**在瀏覽器裡，走進有光、有水、有魚慢慢游過的安靜房間。**

選一個房間，調整時間，待一會兒。這裡沒有輸贏，也沒有要完成的事。
免費，不必註冊。

### [▶ 走進去](https://quiet-places.itsmigu.com/)

建議使用顯示卡較好的電腦。

[English](README.md) · **繁體中文** · [回報問題](https://github.com/ianlkl11234s/quiet-places/issues)

[![房間選單，有每個房間的小圖](docs/images/rooms.jpg)](https://quiet-places.itsmigu.com/)

## 有哪些房間

| 房間 | 裡面有什麼 |
|---|---|
| 水光之間 | 淺海底下的一扇天窗 |
| 樹影午後 | 穿過枝葉的陽光，和靠近地面的錦鯉 |
| 海光之室 | 一扇看海的窗，有三種水位 |
| 雨後天井 | 潮濕的走廊、植物和小魚 |
| 向海的隧道 | 海風和一隻魟魚 |
| 階光之間 | 窗光、紅繩和一條慢慢游的鯊魚 |
| 雪落海窗 | 海雪、水母和白色亞麻 |
| 雪光長廊 | 有銀魚的長廊 |
| 潮風商店街 | 有鬼蝠魟的海邊商店街 |
| 海邊小站 | 海邊的無人車站和跨線橋 |
| 渡海午後 | 渡船的船尾甲板，和一條鯨鯊 |

![陽光穿過水面，照進昏暗的房間](docs/images/waterlight.jpg)

## 怎麼使用

- **環顧四周**：拖曳畫面，或按左右方向鍵。按 Home 回到最初的視角。
- **改變光線**：選晨曦、正午、暮色或月夜，並調整光束強度。
- **播放音樂**：你按下播放前，不會有聲音。
- **停一下**：可以暫停流動，或切換成全螢幕。

光和水是美術效果，不是物理模擬。動物的樣子也經過簡化。

## 在自己的電腦執行

你需要 [Node.js](https://nodejs.org) 22.12 以上版本。檔案包含 3D 模型和聲音，下載量較大。

```bash
git clone --depth 1 https://github.com/ianlkl11234s/quiet-places.git
cd quiet-places
npm ci
npm run dev
```

打開畫面上顯示的網址。使用 TypeScript、Vite、Three.js 和 Blender 製作。

想知道房間怎麼做，可以從[技術文件](docs/TECHNICAL.md)、[場景清單](docs/SCENES.md)和[材質與光照筆記](docs/MATERIALS_AND_LIGHTING.md)開始。

## 授權

這個 repo 目前還沒有授權條款。你可以閱讀程式碼；如果想拿去使用，請[先詢問](https://github.com/ianlkl11234s/quiet-places/issues)。請不要使用裡面的音樂。

---

Migu 的個人專案。歡迎到 [Threads](https://www.threads.com/@ianlkl1314) 打招呼。
