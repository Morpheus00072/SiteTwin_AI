import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  isColor = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Tiled architectural concrete ground with subtle expansion joints and grit */
export function createConcreteSiteTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#535c69';
  ctx.fillRect(0, 0, 512, 512);

  // Fine mineral grain
  for (let i = 0; i < 6500; i++) {
    const x = (i * 97) % 512;
    const y = (i * 223 + Math.floor(i / 512) * 31) % 512;
    const shade = 74 + ((i * 53) % 28);
    ctx.fillStyle = `rgba(${shade}, ${shade + 5}, ${shade + 12}, 0.25)`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle concrete slab joints (4x4 grid)
  ctx.strokeStyle = 'rgba(28, 34, 44, 0.36)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 512; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Soft highlight along slab edge
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.08)';
  ctx.lineWidth = 1;
  for (let i = 2; i < 512; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  return finalizeTexture(c, 7, 5);
}

/** Crisp dark asphalt road with yellow edge lines & dashed center marking */
export function createAsphaltRoadTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = '#252b35';
  ctx.fillRect(0, 0, 512, 256);

  for (let i = 0; i < 5200; i++) {
    const x = (i * 131) % 512;
    const y = (i * 79) % 256;
    const v = 28 + ((i * 37) % 26);
    ctx.fillStyle = `rgba(${v}, ${v + 3}, ${v + 8}, 0.32)`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Tire wear tracks
  ctx.fillStyle = 'rgba(12, 16, 23, 0.28)';
  ctx.fillRect(0, 58, 512, 34);
  ctx.fillRect(0, 164, 512, 34);

  // Subtle amber edge safety stripes
  ctx.fillStyle = '#d99a26';
  ctx.fillRect(0, 12, 512, 5);
  ctx.fillRect(0, 239, 512, 5);

  // Dashed center line
  ctx.fillStyle = '#e2e8f0';
  for (let x = 16; x < 512; x += 96) {
    ctx.fillRect(x, 125, 52, 6);
  }

  return finalizeTexture(c, 4, 1);
}

/** AAC gas-block masonry wall texture */
export function createGasBlockTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#d5d9df';
  ctx.fillRect(0, 0, 256, 256);

  const rows = 8;
  const cols = 4;
  const rh = 256 / rows;
  const cw = 256 / cols;

  for (let r = 0; r < rows; r++) {
    const offset = r % 2 === 0 ? 0 : cw * 0.5;
    for (let col = -1; col <= cols; col++) {
      const shade = 206 + (((r * 17 + col * 31) & 15) - 7);
      ctx.fillStyle = `rgb(${shade}, ${shade + 2}, ${shade + 4})`;
      ctx.fillRect(col * cw + offset + 1, r * rh + 1, cw - 2, rh - 2);
    }
  }
  // Thin mortar adhesive lines
  ctx.strokeStyle = 'rgba(100, 110, 124, 0.55)';
  ctx.lineWidth = 1.5;
  for (let r = 0; r <= rows; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * rh);
    ctx.lineTo(256, r * rh);
    ctx.stroke();
  }
  return finalizeTexture(c, 2, 1);
}

/** Black-and-yellow diagonal hazard stripes for barriers */
export function createHazardStripeTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 64);
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#18181b';
  for (let x = -64; x < 320; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.lineTo(x + 24, 64);
    ctx.lineTo(x + 56, 0);
    ctx.lineTo(x + 32, 0);
    ctx.closePath();
    ctx.fill();
  }
  return finalizeTexture(c, 2, 1);
}

/** Red-and-white barrier arm stripes */
export function createBarrierArmTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 32);
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 32);
  ctx.fillStyle = '#dc2626';
  for (let x = 0; x < 256; x += 64) {
    ctx.fillRect(x, 0, 32, 32);
  }
  return finalizeTexture(c, 2, 1);
}

/** Wood plank texture for pallets */
export function createWoodPalletTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = '#8b643b';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 22) {
    ctx.fillStyle = y % 44 === 0 ? '#9c7246' : '#7f5932';
    ctx.fillRect(0, y, 128, 18);
    ctx.fillStyle = '#473018';
    ctx.fillRect(0, y + 18, 128, 4);
  }
  return finalizeTexture(c, 1, 1);
}

/** Corrugated steel cladding for bytovka modular office */
export function createCorrugatedMetalTexture(baseHex = '#2a3c55'): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 128);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 128);
  for (let x = 0; x < 256; x += 12) {
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    ctx.fillRect(x, 0, 4, 128);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(x + 6, 0, 4, 128);
  }
  return finalizeTexture(c, 3, 1);
}

/** Soft radial glow pool for night floodlights (0 FPS dynamic light cost) */
export function createRadialGlowTexture(innerRgba: string, outerRgba: string): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 124);
  g.addColorStop(0, innerRgba);
  g.addColorStop(0.5, innerRgba.replace(/[\d.]+\)$/, '0.28)'));
  g.addColorStop(1, outerRgba);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Vertical gradient alpha texture for volumetric additive floodlight cones */
export function createConeAlphaTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(64, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.32)');
  g.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** Soft baked ambient-occlusion contact shadow decal under buildings */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 14, 64, 64, 62);
  g.addColorStop(0, 'rgba(5, 8, 14, 0.45)');
  g.addColorStop(0.7, 'rgba(5, 8, 14, 0.18)');
  g.addColorStop(1, 'rgba(5, 8, 14, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** Concrete pad outline with yellow safety border */
export function createPadTexture(labelText: string, borderHex = '#f59e0b'): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 320);
  ctx.fillStyle = '#687382';
  ctx.fillRect(0, 0, 512, 320);

  for (let i = 0; i < 2400; i++) {
    const x = (i * 89) % 512;
    const y = (i * 151) % 320;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(x, y, 3, 3);
  }

  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 10;
  ctx.setLineDash([28, 16]);
  ctx.strokeRect(10, 10, 492, 300);
  ctx.setLineDash([]);

  ctx.fillStyle = 'rgba(248, 250, 252, 0.26)';
  ctx.font = 'bold 28px monospace';
  ctx.fillText(labelText, 26, 292);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
