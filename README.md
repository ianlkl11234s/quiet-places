# Quiet Places (靜隅)

**Quiet rooms with light, water and slow-moving fish, right in your browser.**

Choose a room, set the time of day, and stay for a while. There is nothing to win and nothing to finish.
It is free, and you don't need to sign up.

### [▶ Step inside](https://quiet-places.itsmigu.com/)

The interface is mostly in Chinese. It works best on a computer with a good graphics card.

**English** · [繁體中文](README.zh-TW.md) · [Report a problem](https://github.com/ianlkl11234s/quiet-places/issues)

[![The room menu, showing small pictures of each room](docs/images/rooms.jpg)](https://quiet-places.itsmigu.com/)

## The rooms

| Room | What is there |
|---|---|
| Between water and light (水光之間) | A skylight under a shallow sea |
| Leaf-shadow afternoon (樹影午後) | Sun through branches, and koi near the floor |
| Sea-light room (海光之室) | A window on the sea, with three water levels |
| Courtyard after rain (雨後天井) | A damp corridor, plants and small fish |
| Tunnel to the sea (向海的隧道) | Sea wind and a single ray |
| Light on the stairs (階光之間) | Window light, a red cord and a slow shark |
| Snow at the sea window (雪落海窗) | Marine snow, jellyfish and white linen |
| Snow-lit hall (雪光長廊) | A long hall with icefish |
| Tide-wind arcade (潮風商店街) | A seaside arcade with manta rays |
| Seaside station (海邊小站) | An empty station and a footbridge by the sea |
| Afternoon crossing (渡海午後) | The back deck of a ferry, with a whale shark |

![Sunlight through water in a dark room](docs/images/waterlight.jpg)

## How to use it

- **Look around**: drag, or press the left and right arrow keys. Press Home to go back to the start.
- **Change the light**: choose dawn, noon, dusk or moonlight, and set how strong the beams are.
- **Play music**: music is off until you start it.
- **Take a break**: pause the movement, or go full screen.

The light and water are artistic effects, not a physics simulation. The animals are simplified too.

## How it works

- **Waves and light share one formula.** In the sea-light room, the program follows sunlight through the moving waves and the window, bends it as real water would, and marks where it lands on the floor and walls. That is why the light moves with the sea. See [`Optics.ts`](src/shared/water/Optics.ts) and [`PhotonMap.ts`](src/places/oceanlight/PhotonMap.ts).
- **Ripples run on the graphics card.** In the water-and-light room, the surface is a grid of 128 by 128 points, updated in steps of 1/120 of a second. See [`WaterSimulation.ts`](src/systems/WaterSimulation.ts).
- **Soft indoor light is painted in advance.** Light that bounces around a room is slow to calculate, so Blender does it once and saves the result as a picture. The browser adds only the direct sun. See [`leaflight`](src/places/leaflight/index.ts).
- **Fish watch their neighbors.** In the schools, each fish reacts to its seven nearest neighbors, not to the whole group. See [`schooling`](src/systems/schooling/candidates.ts).
- **Rooms load one at a time.** The code and models for a room are fetched only when you open it. See [`catalog.ts`](src/places/catalog.ts).

## Run it on your computer

You need [Node.js](https://nodejs.org) 22.12 or later. The download is large because it includes 3D models and sound.

```bash
git clone --depth 1 https://github.com/ianlkl11234s/quiet-places.git
cd quiet-places
npm ci
npm run dev
```

Open the address it prints. Built with TypeScript, Vite, Three.js and Blender.

To read how the rooms are made, start with the [technical guide](docs/TECHNICAL.md), the [scene list](docs/SCENES.md), and the notes on [materials and light](docs/MATERIALS_AND_LIGHTING.md) (all in Chinese).

## License

This repository doesn't have a license yet. You can read the code, but please [ask first](https://github.com/ianlkl11234s/quiet-places/issues) if you want to reuse it. The music was made with a paid [Suno](https://suno.com/) plan. Please don't reuse it.

---

A personal project by Migu. Say hello on [Threads](https://www.threads.com/@ianlkl1314).
