import * as THREE from 'three';
import {refractRay, sampleOceanWave, sampleOceanWaveHeight, sampleOceanWaveInto, oceanAbsorption} from '../../shared/water/Optics.ts';

export type OceanPhotonReceiver = 'floor' | 'left' | 'right';
export interface OceanPhotonHit { receiver: OceanPhotonReceiver; entry: THREE.Vector3; position: THREE.Vector3; energy: THREE.Vector3; }
export interface OceanPhotonStats { emitted: number; transmitted: number; received: number; unreceived: number; rays: number; updates: number; }

const PANE_WATER_Z = -5.11, PANE_AIR_Z = -4.89;
const OPENING = {minX: -4.645, maxX: 4.645, minY: .755, maxY: 2.745};
const ROOM = {minX: -5.91, maxX: 5.91, floorY: .095, maxY: 6.91, minZ: -4.89, maxZ: 14};
const ABSORPTION = oceanAbsorption;
const SOURCE = {minX: -14, maxX: 14, minZ: -22, maxZ: -5.14};

function inOpeningCoords(x: number, y: number) {
  return x >= OPENING.minX && x <= OPENING.maxX && y >= OPENING.minY && y <= OPENING.maxY;
}

const _refractOut = {dx: 0, dy: 0, dz: 0, transmission: 0};
function refractInto(ix: number, iy: number, iz: number, nx: number, ny: number, nz: number, nFrom: number, nTo: number): boolean {
  const ilen = Math.hypot(ix, iy, iz);
  const nlen = Math.hypot(nx, ny, nz);
  if (ilen === 0 || nlen === 0 || nFrom <= 0 || nTo <= 0) return false;
  ix /= ilen; iy /= ilen; iz /= ilen;
  nx /= nlen; ny /= nlen; nz /= nlen;
  const ci = -(ix * nx + iy * ny + iz * nz);
  if (ci < 0) return false;
  const eta = nFrom / nTo;
  const sin2 = eta * eta * Math.max(0, 1 - ci * ci);
  if (sin2 >= 1) return false;
  const ct = Math.sqrt(1 - sin2);
  const rs = (nFrom * ci - nTo * ct) / (nFrom * ci + nTo * ct);
  const rp = (nTo * ci - nFrom * ct) / (nTo * ci + nFrom * ct);
  const k = eta * ci - ct;
  let rx = ix * eta + nx * k, ry = iy * eta + ny * k, rz = iz * eta + nz * k;
  const rlen = Math.hypot(rx, ry, rz) || 1;
  _refractOut.dx = rx / rlen; _refractOut.dy = ry / rlen; _refractOut.dz = rz / rlen;
  _refractOut.transmission = 1 - (rs * rs + rp * rp) * .5;
  return true;
}

type FastPhotonHit = {
  receiver: OceanPhotonReceiver;
  entryX: number; entryY: number; entryZ: number;
  posX: number; posY: number; posZ: number;
  energyX: number; energyY: number; energyZ: number;
};

const _waveScratch = {height: 0, dx: 0, dz: 0};
const _hitScratch: FastPhotonHit = {receiver: 'floor', entryX: 0, entryY: 0, entryZ: 0, posX: 0, posY: 0, posZ: 0, energyX: 0, energyY: 0, energyZ: 0};

function traceOceanPhotonFast(
  sx: number, sz: number, sunX: number, sunY: number, sunZ: number,
  incX: number, incY: number, incZ: number,
  time: number, level: number, flat: boolean,
  surfHeight: number, surfDx: number, surfDz: number,
  out: FastPhotonHit
): boolean {
  const originY = level + surfHeight;
  if (!refractInto(incX, incY, incZ, -surfDx, 1, -surfDz, 1, 1.333)) return false;
  const wdx = _refractOut.dx, wdy = _refractOut.dy, wdz = _refractOut.dz, wTrans = _refractOut.transmission;
  if (wdz <= 1e-8) return false;

  const toWaterFace = (PANE_WATER_Z - sz) / wdz;
  if (!(toWaterFace > 0)) return false;
  const wfx = sx + wdx * toWaterFace, wfy = originY + wdy * toWaterFace;
  const wfWaveH = flat ? 0 : sampleOceanWaveHeight(wfx, PANE_WATER_Z, time);
  if (wfy >= level + wfWaveH || !inOpeningCoords(wfx, wfy)) return false;

  if (!flat) for (let i = 1; i <= 12; i++) {
    const step = i * .3;
    const py = originY + sunY * step;
    if (py < level + sampleOceanWaveHeight(sx + sunX * step, sz + sunZ * step, time)) return false;
  }

  if (!refractInto(wdx, wdy, wdz, 0, 0, -1, 1.333, 1.5)) return false;
  const gdx = _refractOut.dx, gdy = _refractOut.dy, gdz = _refractOut.dz, gTrans = _refractOut.transmission;
  if (gdz <= 1e-8) return false;
  const glassDistance = (PANE_AIR_Z - PANE_WATER_Z) / gdz;
  const afx = wfx + gdx * glassDistance, afy = wfy + gdy * glassDistance;
  if (!inOpeningCoords(afx, afy)) return false;

  if (!refractInto(gdx, gdy, gdz, 0, 0, -1, 1.5, 1)) return false;
  const adx = _refractOut.dx, ady = _refractOut.dy, adz = _refractOut.dz, aTrans = _refractOut.transmission;
  const frameT = (-4.75 - PANE_AIR_Z) / adz;
  if (!inOpeningCoords(afx + adx * frameT, afy + ady * frameT)) return false;

  const backT = adz > 1e-8 ? (ROOM.maxZ - PANE_AIR_Z) / adz : Infinity;
  let bestT = Infinity;
  let bestReceiver: OceanPhotonReceiver | undefined;

  if (ady < -1e-8) {
    const t = (ROOM.floorY - afy) / ady;
    if (t > 0 && t < backT && t < bestT) {
      const px = afx + adx * t, pz = PANE_AIR_Z + adz * t;
      if (px >= ROOM.minX && px <= ROOM.maxX && pz >= ROOM.minZ && pz <= ROOM.maxZ) { bestT = t; bestReceiver = 'floor'; }
    }
  }
  if (adx < -1e-8) {
    const t = (ROOM.minX - afx) / adx;
    if (t > 0 && t < backT && t < bestT) {
      const py = afy + ady * t, pz = PANE_AIR_Z + adz * t;
      if (py >= ROOM.floorY && py <= ROOM.maxY && pz >= ROOM.minZ && pz <= ROOM.maxZ) { bestT = t; bestReceiver = 'left'; }
    }
  }
  if (adx > 1e-8) {
    const t = (ROOM.maxX - afx) / adx;
    if (t > 0 && t < backT && t < bestT) {
      const py = afy + ady * t, pz = PANE_AIR_Z + adz * t;
      if (py >= ROOM.floorY && py <= ROOM.maxY && pz >= ROOM.minZ && pz <= ROOM.maxZ) { bestT = t; bestReceiver = 'right'; }
    }
  }
  if (!bestReceiver) return false;

  const trans = wTrans * gTrans * aTrans;
  out.receiver = bestReceiver;
  out.entryX = afx; out.entryY = afy; out.entryZ = PANE_AIR_Z;
  out.posX = afx + adx * bestT; out.posY = afy + ady * bestT; out.posZ = PANE_AIR_Z + adz * bestT;
  out.energyX = Math.exp(-ABSORPTION.x * toWaterFace) * trans;
  out.energyY = Math.exp(-ABSORPTION.y * toWaterFace) * trans;
  out.energyZ = Math.exp(-ABSORPTION.z * toWaterFace) * trans;
  return true;
}

/**
 * Sends one solar photon through the exterior surface and the actual thin pane.
 * `sun` points toward the sun, therefore the incident propagation direction is -sun.
 */
export function traceOceanPhoton(source: THREE.Vector3, sun: THREE.Vector3, time: number, level: number, flat = false): OceanPhotonHit | null {
  const s = flat ? (_waveScratch.height = 0, _waveScratch.dx = 0, _waveScratch.dz = 0, _waveScratch) : sampleOceanWaveInto(source.x, source.z, time, _waveScratch);
  const slen = Math.hypot(sun.x, sun.y, sun.z) || 1;
  if (!traceOceanPhotonFast(source.x, source.z, sun.x, sun.y, sun.z, -sun.x / slen, -sun.y / slen, -sun.z / slen, time, level, flat, s.height, s.dx, s.dz, _hitScratch)) return null;
  return {
    receiver: _hitScratch.receiver,
    entry: new THREE.Vector3(_hitScratch.entryX, _hitScratch.entryY, _hitScratch.entryZ),
    position: new THREE.Vector3(_hitScratch.posX, _hitScratch.posY, _hitScratch.posZ),
    energy: new THREE.Vector3(_hitScratch.energyX, _hitScratch.energyY, _hitScratch.energyZ),
  };
}
// Keep unused named imports referenced only if needed by tree-shaking; refractRay/sampleOceanWave stay exported from Optics.ts.
void refractRay; void sampleOceanWave;

type ReceiverTexture = {data: Float32Array; width: number; height: number; texture: THREE.DataTexture;};
function createTexture(width: number, height: number): ReceiverTexture {
  const data = new Float32Array(width * height * 4);
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return {data, width, height, texture};
}
function clear(texture: ReceiverTexture) { texture.data.fill(0); }
const VOLUME = {width: 32, height: 20, depth: 48, min: new THREE.Vector3(ROOM.minX, ROOM.floorY, ROOM.minZ), max: new THREE.Vector3(ROOM.maxX, ROOM.maxY, ROOM.maxZ)};
const VOL_INV_X = (VOLUME.width - 1) / (VOLUME.max.x - VOLUME.min.x);
const VOL_INV_Y = (VOLUME.height - 1) / (VOLUME.max.y - VOLUME.min.y);
const VOL_INV_Z = (VOLUME.depth - 1) / (VOLUME.max.z - VOLUME.min.z);
function splatVolumeCoords(data: Float32Array, px: number, py: number, pz: number, value: number) {
  const u = (px - VOLUME.min.x) * VOL_INV_X;
  const v = (py - VOLUME.min.y) * VOL_INV_Y;
  const w = (pz - VOLUME.min.z) * VOL_INV_Z;
  const x0 = Math.floor(u), y0 = Math.floor(v), z0 = Math.floor(w), fx = u - x0, fy = v - y0, fz = w - z0;
  for (let dz = 0; dz <= 1; dz++) {
    const z = z0 + dz;
    if (z < 0 || z >= VOLUME.depth) continue;
    const wz = (dz ? fz : 1 - fz) * value;
    const zBase = z * VOLUME.height;
    for (let dy = 0; dy <= 1; dy++) {
      const y = y0 + dy;
      if (y < 0 || y >= VOLUME.height) continue;
      const wyz = (dy ? fy : 1 - fy) * wz;
      const yBase = (zBase + y) * VOLUME.width;
      for (let dx = 0; dx <= 1; dx++) {
        const x = x0 + dx;
        if (x < 0 || x >= VOLUME.width) continue;
        data[yBase + x] += (dx ? fx : 1 - fx) * wyz;
      }
    }
  }
}

const INV_TWO_SIGMA2 = 1 / (2 * 1.25 * 1.25);
const _wx = new Float64Array(7);
const _wy = new Float64Array(7);
function splatCoords(texture: ReceiverTexture, u: number, v: number, ex: number, ey: number, ez: number, area: number) {
  const w = texture.width, h = texture.height;
  const x = THREE.MathUtils.clamp(u, 0, 1) * (w - 1), y = THREE.MathUtils.clamp(v, 0, 1) * (h - 1);
  const x0 = Math.round(x), y0 = Math.round(y);
  // Separable Gaussian weights: 14 exp() calls instead of 98, bit-identical kernel.
  let sumX = 0, sumY = 0;
  for (let o = -3; o <= 3; o++) {
    const ix = x0 + o;
    const kx = ix >= 0 && ix < w ? Math.exp(-((ix - x) * (ix - x)) * INV_TWO_SIGMA2) : 0;
    _wx[o + 3] = kx; sumX += kx;
    const iy = y0 + o;
    const ky = iy >= 0 && iy < h ? Math.exp(-((iy - y) * (iy - y)) * INV_TWO_SIGMA2) : 0;
    _wy[o + 3] = ky; sumY += ky;
  }
  const invTotal = 1 / (sumX * sumY);
  const invArea = 1 / area;
  const data = texture.data;
  for (let oy = -3; oy <= 3; oy++) {
    const ky = _wy[oy + 3];
    if (ky === 0) continue;
    const rowBase = (y0 + oy) * w;
    const wyNorm = ky * invTotal;
    for (let ox = -3; ox <= 3; ox++) {
      const kx = _wx[ox + 3];
      if (kx === 0) continue;
      const weight = kx * wyNorm;
      const i = (rowBase + x0 + ox) * 4, scale = weight * invArea;
      data[i] += ex * scale; data[i + 1] += ey * scale; data[i + 2] += ez * scale; data[i + 3] += weight;
    }
  }
}

export function createOceanPhotonMap() {
  const floor = createTexture(192, 256), left = createTexture(256, 128), right = createTexture(256, 128);
  const volumeData = new Float32Array(VOLUME.width * VOLUME.height * VOLUME.depth);
  const volume = new THREE.Data3DTexture(volumeData, VOLUME.width, VOLUME.height, VOLUME.depth);
  volume.format = THREE.RedFormat; volume.type = THREE.FloatType; volume.colorSpace = THREE.NoColorSpace;
  volume.minFilter = THREE.LinearFilter; volume.magFilter = THREE.LinearFilter; volume.generateMipmaps = false; volume.needsUpdate = true;
  const voxelVolume = (VOLUME.max.x - VOLUME.min.x) * (VOLUME.max.y - VOLUME.min.y) * (VOLUME.max.z - VOLUME.min.z) / (VOLUME.width * VOLUME.height * VOLUME.depth);
  const floorCellArea = (ROOM.maxX - ROOM.minX) * (ROOM.maxZ - ROOM.minZ) / (floor.width * floor.height);
  const wallCellArea = (ROOM.maxZ - ROOM.minZ) * (ROOM.maxY - ROOM.floorY) / (left.width * left.height);
  const invRoomX = 1 / (ROOM.maxX - ROOM.minX), invRoomY = 1 / (ROOM.maxY - ROOM.floorY), invRoomZ = 1 / (ROOM.maxZ - ROOM.minZ);
  const stats: OceanPhotonStats = {emitted: 0, transmitted: 0, received: 0, unreceived: 0, rays: 0, updates: 0};
  let disposed = false, lastTime = -Infinity, lastLevel = NaN, lastQuality = false;
  const lastSun = new THREE.Vector3(NaN, NaN, NaN);
  const update = (time: number, level: number, sun: THREE.Vector3, lowQuality = false) => {
    if (disposed) return;
    const changed = level !== lastLevel || lowQuality !== lastQuality || !sun.equals(lastSun);
    if (!changed && time >= lastTime && time - lastTime < 1 / 15 - 1e-7) return;
    lastTime = time; lastLevel = level; lastQuality = lowQuality; lastSun.copy(sun);
    clear(floor); clear(left); clear(right); volumeData.fill(0);
    Object.assign(stats, {emitted: 0, transmitted: 0, received: 0, unreceived: 0, rays: 0});
    const nx = lowQuality ? 64 : 128, nz = lowQuality ? 48 : 96;
    const xEdges = new Float64Array(nx + 1);
    for (let i = 0; i <= nx; i++) { const q = i / nx * 2 - 1; xEdges[i] = Math.sign(q) * Math.abs(q) ** 1.6 * SOURCE.maxX; }
    const zEdges = new Float64Array(nz + 1);
    for (let i = 0; i <= nz; i++) zEdges[i] = SOURCE.maxZ - (SOURCE.maxZ - SOURCE.minZ) * (i / nz) ** 2.5;
    const sunLen = Math.hypot(sun.x, sun.y, sun.z) || 1;
    const dirX = -sun.x / sunLen, dirY = -sun.y / sunLen, dirZ = -sun.z / sunLen;
    for (let iz = 0; iz < nz; iz++) {
      const z0 = zEdges[iz], z1 = zEdges[iz + 1], dz = z0 - z1, sz = (z0 + z1) * .5;
      for (let ix = 0; ix < nx; ix++) {
        const x0 = xEdges[ix], x1 = xEdges[ix + 1], horizontalArea = (x1 - x0) * dz, sx = (x0 + x1) * .5;
        const w = sampleOceanWaveInto(sx, sz, time, _waveScratch);
        const nLen = Math.hypot(-w.dx, 1, -w.dz);
        const nDotDir = (-w.dx * dirX + dirY - w.dz * dirZ) / nLen;
        const flux = horizontalArea * Math.max(0, -nDotDir) * nLen;
        if (!(flux > 0)) continue;
        stats.emitted += flux; stats.rays++;
        if (!traceOceanPhotonFast(sx, sz, sun.x, sun.y, sun.z, dirX, dirY, dirZ, time, level, false, w.height, w.dx, w.dz, _hitScratch)) {
          stats.unreceived += flux; continue;
        }
        const ex = _hitScratch.energyX * flux, ey = _hitScratch.energyY * flux, ez = _hitScratch.energyZ * flux;
        const segX = _hitScratch.posX - _hitScratch.entryX, segY = _hitScratch.posY - _hitScratch.entryY, segZ = _hitScratch.posZ - _hitScratch.entryZ;
        const distance = Math.hypot(segX, segY, segZ);
        if (distance > 0) {
          const steps = Math.max(1, Math.ceil(distance / .3)), scalar = (ex + ey + ez) / 3;
          const stepVal = scalar * (distance / steps) / voxelVolume;
          for (let step = 0; step < steps; step++) {
            const frac = (step + .5) / steps;
            splatVolumeCoords(volumeData, _hitScratch.entryX + segX * frac, _hitScratch.entryY + segY * frac, _hitScratch.entryZ + segZ * frac, stepVal);
          }
        }
        if (_hitScratch.receiver === 'floor') {
          splatCoords(floor, (_hitScratch.posX - ROOM.minX) * invRoomX, (_hitScratch.posZ - ROOM.minZ) * invRoomZ, ex, ey, ez, floorCellArea);
        } else {
          const receiver = _hitScratch.receiver === 'left' ? left : right;
          splatCoords(receiver, (_hitScratch.posZ - ROOM.minZ) * invRoomZ, (_hitScratch.posY - ROOM.floorY) * invRoomY, ex, ey, ez, wallCellArea);
        }
        const power = (ex + ey + ez) / 3;
        stats.transmitted += power; stats.received += power; stats.unreceived += Math.max(0, flux - power);
      }
    }
    floor.texture.needsUpdate = left.texture.needsUpdate = right.texture.needsUpdate = volume.needsUpdate = true;
    stats.updates++;
  };
  return {textures: {floor: floor.texture, left: left.texture, right: right.texture}, volume, update, dispose() { if (disposed) return; disposed = true; floor.texture.dispose(); left.texture.dispose(); right.texture.dispose(); volume.dispose(); }, stats};
}
