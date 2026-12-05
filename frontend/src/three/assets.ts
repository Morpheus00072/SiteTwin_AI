import * as THREE from 'three';
import {
  createBarrierArmTexture,
  createConeAlphaTexture,
  createCorrugatedMetalTexture,
  createGasBlockTexture,
  createHazardStripeTexture,
  createPadTexture,
  createRadialGlowTexture,
  createWoodPalletTexture,
} from './textures';

export interface TowerCraneRig {
  root: THREE.Group;
  slewingGroup: THREE.Group;
  trolleyGroup: THREE.Group;
  cableMesh: THREE.Mesh;
  hookGroup: THREE.Group;
  hazardRing: THREE.Mesh;
  apexBeaconMat: THREE.MeshStandardMaterial;
}

export interface KamazRig {
  root: THREE.Group;
  wheels: THREE.Mesh[];
  cargoMeshes: THREE.Mesh[];
  headlightMat: THREE.MeshStandardMaterial;
  headlightCones: THREE.Mesh[];
  taillightMat: THREE.MeshStandardMaterial;
}

export interface FloodlightRig {
  lampMats: THREE.MeshStandardMaterial[];
  coneMats: THREE.MeshBasicMaterial[];
  groundPoolMats: THREE.MeshBasicMaterial[];
}

export interface WarehousePalletsRig {
  group: THREE.Group;
  roofGroup: THREE.Group;
  shutterMesh: THREE.Mesh;
  doorHitMesh: THREE.Mesh;
  doorLedMat: THREE.MeshStandardMaterial;
  interiorLampMat: THREE.MeshStandardMaterial;
  camLedMat: THREE.MeshStandardMaterial;
  woodInst: THREE.InstancedMesh;
  blockInst: THREE.InstancedMesh;
  missingFrames: THREE.Mesh[];
  updateCount: (actual: number, invoice: number) => void;
}

export interface WarehouseRebarRig {
  group: THREE.Group;
  bundleInst: THREE.InstancedMesh;
  updateCount: (actual: number) => void;
}

export interface BytovkaRig {
  group: THREE.Group;
  roofGroup: THREE.Group;
  windowMat: THREE.MeshStandardMaterial;
  interiorLampMat: THREE.MeshStandardMaterial;
  cam4LedMat: THREE.MeshStandardMaterial;
}

export interface KppRig {
  group: THREE.Group;
  roofMesh: THREE.Mesh;
  barrierPivot: THREE.Group;
  barrierHitMesh: THREE.Mesh;
  barrierLedMat: THREE.MeshStandardMaterial;
  windowMat: THREE.MeshStandardMaterial;
  camLedMat: THREE.MeshStandardMaterial;
}

/** Build detailed industrial lattice Tower Crane using InstancedMesh for braces */
export function buildTowerCrane(): TowerCraneRig {
  const root = new THREE.Group();
  root.position.set(-2.0, 0, 0.0);

  const yellowMat = new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.38, metalness: 0.55 });
  const darkSteelMat = new THREE.MeshStandardMaterial({ color: '#273140', roughness: 0.45, metalness: 0.72 });
  const concreteMat = new THREE.MeshStandardMaterial({ color: '#78828e', roughness: 0.88, metalness: 0.05 });
  const cabGlassMat = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    roughness: 0.12,
    metalness: 0.7,
    transparent: true,
    opacity: 0.78,
  });

  const pad = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.45, 3.4), concreteMat);
  pad.position.y = 0.225;
  pad.castShadow = true;
  pad.receiveShadow = true;
  root.add(pad);

  for (const [bx, bz] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) {
    const blk = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.75, 0.95), concreteMat);
    blk.position.set(bx, 0.72, bz);
    blk.castShadow = true;
    root.add(blk);
  }

  const hazardRing = new THREE.Mesh(
    new THREE.RingGeometry(3.85, 4.55, 48),
    new THREE.MeshBasicMaterial({
      color: '#ef4444',
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  hazardRing.rotation.x = -Math.PI / 2;
  hazardRing.position.y = 0.04;
  root.add(hazardRing);

  const hazardFill = new THREE.Mesh(
    new THREE.CircleGeometry(3.85, 48),
    new THREE.MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.06, depthWrite: false })
  );
  hazardFill.rotation.x = -Math.PI / 2;
  hazardFill.position.y = 0.03;
  root.add(hazardFill);

  const mastH = 15.2;
  const half = 0.56;
  const chordGeo = new THREE.BoxGeometry(0.14, mastH, 0.14);
  for (const [cx, cz] of [[-half, -half], [half, -half], [-half, half], [half, half]]) {
    const chord = new THREE.Mesh(chordGeo, yellowMat);
    chord.position.set(cx, mastH / 2 + 0.4, cz);
    chord.castShadow = true;
    root.add(chord);
  }

  const levels = 11;
  const stepH = mastH / levels;
  const braceGeo = new THREE.BoxGeometry(1, 0.075, 0.075);
  const braceMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (let i = 0; i < levels; i++) {
    const y0 = 0.45 + i * stepH;
    const yMid = y0 + stepH * 0.5;
    const diagLen = Math.hypot(half * 2, stepH);
    const diagAngle = Math.atan2(stepH, half * 2);

    for (let s = 0; s < 4; s++) {
      const px = s === 1 ? half : s === 3 ? -half : 0;
      const pz = s === 0 ? half : s === 2 ? -half : 0;
      dummy.position.set(px, y0 + stepH, pz);
      dummy.rotation.set(0, (s * Math.PI) / 2, 0);
      dummy.scale.set(half * 2, 1, 1);
      dummy.updateMatrix();
      braceMatrices.push(dummy.matrix.clone());

      dummy.position.set(px, yMid, pz);
      dummy.rotation.set(0, (s * Math.PI) / 2, (i % 2 === 0 ? 1 : -1) * diagAngle);
      dummy.scale.set(diagLen, 1, 1);
      dummy.updateMatrix();
      braceMatrices.push(dummy.matrix.clone());
    }
  }

  const mastBraces = new THREE.InstancedMesh(braceGeo, yellowMat, braceMatrices.length);
  braceMatrices.forEach((m, idx) => mastBraces.setMatrixAt(idx, m));
  mastBraces.instanceMatrix.needsUpdate = true;
  root.add(mastBraces);

  const slewingGroup = new THREE.Group();
  slewingGroup.position.y = mastH + 0.4;
  root.add(slewingGroup);

  const turntable = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.9, 0.65, 16), darkSteelMat);
  turntable.position.y = 0.25;
  slewingGroup.add(turntable);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.85, 1.3), yellowMat);
  cab.position.set(0.3, 0.65, 1.25);
  cab.castShadow = true;
  slewingGroup.add(cab);
  const cabGlass = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.1, 1.36), cabGlassMat);
  cabGlass.position.set(0.45, 0.78, 1.25);
  slewingGroup.add(cabGlass);

  const apex = new THREE.Mesh(new THREE.ConeGeometry(0.75, 3.2, 4), yellowMat);
  apex.position.y = 2.6;
  apex.rotation.y = Math.PI / 4;
  apex.castShadow = true;
  slewingGroup.add(apex);

  const apexBeaconMat = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#ef4444',
    emissiveIntensity: 2.0,
    roughness: 0.2,
  });
  const apexBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 12), apexBeaconMat);
  apexBeacon.position.y = 4.25;
  slewingGroup.add(apexBeacon);

  const jibLen = 13.8;
  const cJibLen = 5.2;
  const totalLen = jibLen + cJibLen;
  const xOffset = (jibLen - cJibLen) * 0.5;

  const lowerLeft = new THREE.Mesh(new THREE.BoxGeometry(totalLen, 0.14, 0.14), yellowMat);
  lowerLeft.position.set(xOffset, 0.95, 0.45);
  lowerLeft.castShadow = true;
  slewingGroup.add(lowerLeft);
  const lowerRight = lowerLeft.clone();
  lowerRight.position.z = -0.45;
  slewingGroup.add(lowerRight);

  const topChord = new THREE.Mesh(new THREE.BoxGeometry(totalLen - 0.6, 0.14, 0.14), yellowMat);
  topChord.position.set(xOffset - 0.2, 1.85, 0);
  topChord.castShadow = true;
  slewingGroup.add(topChord);

  const jibSegs = 16;
  const jibMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < jibSegs; i++) {
    const x = -cJibLen + 0.5 + (i / jibSegs) * (totalLen - 1.0);
    for (const side of [-1, 1]) {
      dummy.position.set(x, 1.4, side * 0.22);
      dummy.rotation.set(side * 0.46, 0, 0);
      dummy.scale.set(0.08, 1.02, 0.08);
      dummy.updateMatrix();
      jibMatrices.push(dummy.matrix.clone());
    }
    dummy.position.set(x, 0.95, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0.08, 0.08, 0.9);
    dummy.updateMatrix();
    jibMatrices.push(dummy.matrix.clone());
  }
  const jibStruts = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), yellowMat, jibMatrices.length);
  jibMatrices.forEach((m, i) => jibStruts.setMatrixAt(i, m));
  jibStruts.instanceMatrix.needsUpdate = true;
  slewingGroup.add(jibStruts);

  const makeStay = (xEnd: number, yEnd: number) => {
    const p1 = new THREE.Vector3(0, 4.0, 0);
    const p2 = new THREE.Vector3(xEnd, yEnd, 0);
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, p1.distanceTo(p2), 6), darkSteelMat);
    cyl.position.copy(p1).add(p2).multiplyScalar(0.5);
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p2.clone().sub(p1).normalize());
    slewingGroup.add(cyl);
  };
  makeStay(9.5, 1.85);
  makeStay(-4.6, 1.85);

  const cw = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.35, 1.55), concreteMat);
  cw.position.set(-4.1, 1.25, 0);
  cw.castShadow = true;
  slewingGroup.add(cw);

  const trolleyGroup = new THREE.Group();
  trolleyGroup.position.set(8.0, 0.75, 0);
  slewingGroup.add(trolleyGroup);
  trolleyGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.35, 1.05), darkSteelMat));

  const cableMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 6), darkSteelMat);
  cableMesh.position.y = -2.5;
  cableMesh.scale.y = 5;
  trolleyGroup.add(cableMesh);

  const hookGroup = new THREE.Group();
  hookGroup.position.y = -5.0;
  trolleyGroup.add(hookGroup);
  hookGroup.add(
    new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.5, 0.3),
      new THREE.MeshStandardMaterial({ map: createHazardStripeTexture(), roughness: 0.4, metalness: 0.3 })
    )
  );
  const loadPallet = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 0.72, 0.95),
    new THREE.MeshStandardMaterial({ map: createGasBlockTexture(), roughness: 0.82 })
  );
  loadPallet.position.y = -0.82;
  loadPallet.castShadow = true;
  hookGroup.add(loadPallet);

  return { root, slewingGroup, trolleyGroup, cableMesh, hookGroup, hazardRing, apexBeaconMat };
}

/** Build detailed orange KamAZ flatbed truck with rotating wheels & night headlight cones */
export function buildKamazTruck(): KamazRig {
  const root = new THREE.Group();
  const cabMat = new THREE.MeshStandardMaterial({ color: '#ea580c', roughness: 0.35, metalness: 0.38 });
  const chassisMat = new THREE.MeshStandardMaterial({ color: '#1e2530', roughness: 0.65, metalness: 0.55 });
  const bedMat = new THREE.MeshStandardMaterial({ color: '#3b4a5e', roughness: 0.55, metalness: 0.45 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#0ea5e9', roughness: 0.08, metalness: 0.85 });
  const tireMat = new THREE.MeshStandardMaterial({ color: '#181a1f', roughness: 0.92, metalness: 0.05 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.35, metalness: 0.75 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.48, 6.2), chassisMat);
  chassis.position.set(0, 0.78, 0);
  chassis.castShadow = true;
  root.add(chassis);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.28, 1.95, 1.95), cabMat);
  cab.position.set(0, 1.92, 2.05);
  cab.castShadow = true;
  root.add(cab);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.65, 0.08), chassisMat);
  grille.position.set(0, 1.48, 3.04);
  root.add(grille);

  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.72, 0.08), glassMat);
  windshield.position.set(0, 2.34, 3.03);
  root.add(windshield);

  const sideWin = new THREE.Mesh(new THREE.BoxGeometry(2.33, 0.64, 0.95), glassMat);
  sideWin.position.set(0, 2.34, 2.15);
  root.add(sideWin);

  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.36, 0.25), chassisMat);
  bumper.position.set(0, 0.76, 3.12);
  root.add(bumper);

  const roofBeacon = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.16, 0.24),
    new THREE.MeshStandardMaterial({ color: '#f59e0b', emissive: '#f59e0b', emissiveIntensity: 0.9 })
  );
  roofBeacon.position.set(0, 2.98, 2.2);
  root.add(roofBeacon);

  const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(2.32, 0.24, 3.95), bedMat);
  bedFloor.position.set(0, 1.16, -1.05);
  bedFloor.castShadow = true;
  bedFloor.receiveShadow = true;
  root.add(bedFloor);

  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.56, 3.95), bedMat);
    rail.position.set(side * 1.1, 1.54, -1.05);
    rail.castShadow = true;
    root.add(rail);
  }
  const backRail = new THREE.Mesh(new THREE.BoxGeometry(2.32, 0.56, 0.12), bedMat);
  backRail.position.set(0, 1.54, -2.98);
  root.add(backRail);

  const cargoMat = new THREE.MeshStandardMaterial({ map: createGasBlockTexture(), roughness: 0.8 });
  const cargoMeshes: THREE.Mesh[] = [];
  for (const [cx, cz] of [[-0.5, -0.2], [0.5, -0.2], [-0.5, -1.85], [0.5, -1.85]]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.85, 1.15), cargoMat);
    p.position.set(cx, 1.72, cz);
    p.castShadow = true;
    root.add(p);
    cargoMeshes.push(p);
  }

  const wheels: THREE.Mesh[] = [];
  const wheelGeo = new THREE.CylinderGeometry(0.52, 0.52, 0.36, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.39, 10);
  hubGeo.rotateZ(Math.PI / 2);

  for (const zPos of [1.95, -1.1, -2.25]) {
    for (const side of [-1, 1]) {
      const w = new THREE.Mesh(wheelGeo, tireMat);
      w.position.set(side * 1.08, 0.52, zPos);
      w.castShadow = true;
      w.add(new THREE.Mesh(hubGeo, rimMat));
      root.add(w);
      wheels.push(w);
    }
  }

  const headlightMat = new THREE.MeshStandardMaterial({ color: '#fef3c7', emissive: '#fde68a', emissiveIntensity: 0.3 });
  const coneGeo = new THREE.ConeGeometry(1.4, 5.2, 16, 1, true);
  coneGeo.translate(0, -2.6, 0);
  coneGeo.rotateX(-Math.PI / 2 + 0.14);
  const coneMat = new THREE.MeshBasicMaterial({
    color: '#fef08a',
    alphaMap: createConeAlphaTexture(),
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const headlightCones: THREE.Mesh[] = [];
  for (const side of [-0.76, 0.76]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.08), headlightMat);
    hl.position.set(side, 0.84, 3.24);
    root.add(hl);
    const beam = new THREE.Mesh(coneGeo, coneMat);
    beam.position.set(side, 0.82, 3.28);
    root.add(beam);
    headlightCones.push(beam);
  }

  const taillightMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#dc2626', emissiveIntensity: 0.8 });
  for (const side of [-0.82, 0.82]) {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.06), taillightMat);
    tl.position.set(side, 0.92, -3.11);
    root.add(tl);
  }

  return { root, wheels, cargoMeshes, headlightMat, headlightCones, taillightMat };
}

/**
 * Build COVERED Warehouse #1 Hangar Room with full interior!
 *  - Interior shelves, boxes, yellow pallet jack (рохля), ceiling LEDs, indoor CAM-02 camera
 *  - Animated clickable motorized roll-up shutter door (userData.interactive = 'warehouse_door')
 *  - Cutaway removable roofGroup (automatically shown inside CAM-02, hidden in Free 3D cutaway!)
 *  - 20 AAC gas-block pallet slots via InstancedMesh arranged around a walkable center aisle
 */
export function buildWarehousePallets(): WarehousePalletsRig {
  const group = new THREE.Group();
  group.position.set(-11.5, 0, -7.5);

  const W = 9.8; // x: -4.9 .. +4.9  (world: -16.4 .. -6.6)
  const D = 6.6; // z: -3.3 .. +3.3  (world: -10.8 .. -4.2)
  const H = 4.2;

  // Epoxy/concrete warehouse floor pad
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(W, 0.14, D),
    new THREE.MeshStandardMaterial({
      map: createPadTexture('SKLAD #1 • ROOM • CAM-02', '#f59e0b'),
      roughness: 0.72,
      metalness: 0.08,
    })
  );
  pad.position.y = 0.07;
  pad.receiveShadow = true;
  group.add(pad);

  // Subtle painted safety aisle leading straight in from south roll-up door (+Z)
  const aisle = new THREE.Mesh(
    new THREE.PlaneGeometry(2.7, 4.1),
    new THREE.MeshBasicMaterial({ color: '#10b981', transparent: true, opacity: 0.12, depthWrite: false })
  );
  aisle.rotation.x = -Math.PI / 2;
  aisle.position.set(0.0, 0.148, 1.15);
  group.add(aisle);

  // Corrugated steel hangar walls (lighter painted interior reflection feel)
  const wallOuterMat = new THREE.MeshStandardMaterial({
    map: createCorrugatedMetalTexture('#35455b'),
    roughness: 0.58,
    metalness: 0.36,
  });
  const wallAccentMat = new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.4 });
  const steelMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.7 });

  // Back wall (North, z = -D/2)
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.22), wallOuterMat);
  backWall.position.set(0, H / 2, -D / 2);
  backWall.castShadow = true;
  backWall.receiveShadow = true;
  group.add(backWall);

  // West wall (x = -W/2)
  const westWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, H, D), wallOuterMat);
  westWall.position.set(-W / 2, H / 2, 0);
  westWall.castShadow = true;
  westWall.receiveShadow = true;
  group.add(westWall);

  // East wall (x = +W/2)
  const eastWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, H, D), wallOuterMat);
  eastWall.position.set(W / 2, H / 2, 0);
  eastWall.castShadow = true;
  eastWall.receiveShadow = true;
  group.add(eastWall);

  // Front wall (South, z = +D/2) split around wide 3.4m x 3.0m roll-up door opening!
  const doorW = 3.4;
  const doorH = 3.0;
  const sideW = (W - doorW) / 2;
  const frontL = new THREE.Mesh(new THREE.BoxGeometry(sideW, H, 0.22), wallOuterMat);
  frontL.position.set(-(doorW / 2 + sideW / 2), H / 2, D / 2);
  frontL.castShadow = true;
  frontL.receiveShadow = true;
  group.add(frontL);

  const frontR = frontL.clone();
  frontR.position.x = doorW / 2 + sideW / 2;
  group.add(frontR);

  const lintelH = H - doorH;
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.3, lintelH, 0.28), wallOuterMat);
  lintel.position.set(0, doorH + lintelH / 2, D / 2);
  lintel.castShadow = true;
  group.add(lintel);

  // Hazard yellow door jamb frame + roll-up shutter box
  const hazMat = new THREE.MeshStandardMaterial({ map: createHazardStripeTexture(), roughness: 0.55 });
  for (const sx of [-doorW / 2, doorW / 2]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.18, doorH, 0.32), hazMat);
    jamb.position.set(sx, doorH / 2, D / 2);
    group.add(jamb);
  }
  const shutterBox = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.24, 0.42, 0.44), steelMat);
  shutterBox.position.set(0, doorH + 0.16, D / 2 + 0.06);
  group.add(shutterBox);

  // Accent amber band wrapping top of walls
  const bandB = new THREE.Mesh(new THREE.BoxGeometry(W + 0.08, 0.2, 0.26), wallAccentMat);
  bandB.position.set(0, H - 0.25, -D / 2);
  group.add(bandB);

  // Status LED lamp above warehouse door (green = open, red = locked!)
  const doorLedMat = new THREE.MeshStandardMaterial({
    color: '#10b981',
    emissive: '#10b981',
    emissiveIntensity: 2.0,
    roughness: 0.2,
  });
  const doorLed = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.18, 0.18), doorLedMat);
  doorLed.position.set(0, doorH + 0.52, D / 2 + 0.18);
  group.add(doorLed);

  // Animated motorized roll-up shutter door (pivoted/scaled from top y = doorH)
  const shutterGeo = new THREE.BoxGeometry(doorW - 0.08, doorH, 0.1);
  shutterGeo.translate(0, -doorH / 2, 0);
  const shutterMesh = new THREE.Mesh(
    shutterGeo,
    new THREE.MeshStandardMaterial({
      map: createCorrugatedMetalTexture('#64748b'),
      roughness: 0.42,
      metalness: 0.65,
    })
  );
  shutterMesh.position.set(0, doorH, D / 2);
  shutterMesh.scale.y = 0.08; // starts open
  group.add(shutterMesh);

  // Generous clickable hit box for the warehouse gate
  const doorHitMesh = new THREE.Mesh(
    new THREE.BoxGeometry(doorW + 0.5, doorH + 0.8, 1.4),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  doorHitMesh.position.set(0, doorH / 2 + 0.2, D / 2);
  doorHitMesh.userData.interactive = 'warehouse_door';
  group.add(doorHitMesh);

  // Interior ceiling LED bar (always visible lightly, bright inside CAM-02 & night)
  const interiorLampMat = new THREE.MeshStandardMaterial({
    color: '#e0f2fe',
    emissive: '#bae6fd',
    emissiveIntensity: 1.4,
    roughness: 0.2,
  });

  // Cutaway Roof Group (hidden in Free 3D cutaway mode, shown when inside CAM-02 or Roofs ON!)
  const roofGroup = new THREE.Group();
  const roofMat = new THREE.MeshStandardMaterial({
    color: '#253244',
    roughness: 0.6,
    metalness: 0.45,
    side: THREE.DoubleSide,
  });
  const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(W + 0.5, 0.18, D + 0.5), roofMat);
  roofSlab.position.set(0, H + 0.09, 0);
  roofSlab.castShadow = true;
  roofGroup.add(roofSlab);

  for (const lz of [-1.4, 1.3]) {
    const truss = new THREE.Mesh(new THREE.BoxGeometry(W - 0.3, 0.16, 0.16), steelMat);
    truss.position.set(0, H - 0.12, lz);
    roofGroup.add(truss);
    for (const lx of [-2.4, 2.4]) {
      const tube = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.22), interiorLampMat);
      tube.position.set(lx, H - 0.24, lz);
      roofGroup.add(tube);
    }
  }
  group.add(roofGroup);

  // Indoor steel wall rack along west wall (paint buckets, cement bags, boxes)
  const rackMat = new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.45, metalness: 0.6 });
  for (const rz of [-2.2, 0.2, 2.2]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 2.7, 0.09), rackMat);
    post.position.set(-4.35, 1.4, rz);
    group.add(post);
  }
  for (const sy of [0.95, 1.85, 2.65]) {
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.07, 4.6), steelMat);
    shelf.position.set(-4.35, sy, 0.0);
    group.add(shelf);
  }
  const crateMat = new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.8 });
  const bucketMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.4 });
  for (let i = 0; i < 4; i++) {
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.42, 0.72), crateMat);
    crate.position.set(-4.35, 1.2, -1.6 + i * 1.05);
    group.add(crate);
    const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.14, 0.34, 8), bucketMat);
    bucket.position.set(-4.35, 2.06, -1.5 + i * 0.95);
    group.add(bucket);
  }

  // Yellow hand pallet jack (рохля) parked inside right of door
  const jackMat = new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.35, metalness: 0.5 });
  const forkL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 1.15), jackMat);
  forkL.position.set(1.65, 0.19, 1.9);
  const forkR = forkL.clone();
  forkR.position.x = 2.05;
  const jackCol = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.05, 0.18), steelMat);
  jackCol.position.set(1.85, 0.68, 2.45);
  group.add(forkL, forkR, jackCol);

  // Indoor CAM-02 camera body mounted in NW ceiling corner
  const camBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.4, 0.22, 0.24),
    new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.3 })
  );
  camBody.position.set(-4.45, 3.72, -2.85);
  camBody.rotation.set(0.32, 0.78, 0);
  group.add(camBody);
  const camLedMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#ef4444', emissiveIntensity: 2.2 });
  const camLed = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), camLedMat);
  camLed.position.set(-4.26, 3.75, -2.66);
  group.add(camLed);

  // 20 AAC gas-block pallet slots arranged neatly leaving a clear central walkable aisle!
  // 2 stacked tiers (10 base slots x 2 height = 20 slots total) so room feels spacious & real!
  const maxSlots = 20;
  const woodGeo = new THREE.BoxGeometry(1.16, 0.14, 0.96);
  const blockGeo = new THREE.BoxGeometry(1.08, 0.72, 0.88);
  const woodMat = new THREE.MeshStandardMaterial({ map: createWoodPalletTexture(), roughness: 0.88 });
  const blockMat = new THREE.MeshStandardMaterial({ map: createGasBlockTexture(), roughness: 0.76 });

  const woodInst = new THREE.InstancedMesh(woodGeo, woodMat, maxSlots);
  const blockInst = new THREE.InstancedMesh(blockGeo, blockMat, maxSlots);
  woodInst.castShadow = true;
  woodInst.receiveShadow = true;
  blockInst.castShadow = true;
  blockInst.receiveShadow = true;

  // 10 floor footprints: 5 along north back wall + 2 west side + 3 east side (aisle clear at x≈0, z≈+1.2!)
  const baseCoords: Array<[number, number]> = [
    [-2.9, -2.25], [-1.45, -2.25], [0.0, -2.25], [1.45, -2.25], [2.9, -2.25],
    [-2.9, -0.95], [-2.9, 0.55],
    [3.15, -0.95], [3.15, 0.45], [3.15, 1.85],
  ];

  const slotMatrices: THREE.Matrix4[] = [];
  const blockMatrices: THREE.Matrix4[] = [];
  const missingFrames: THREE.Mesh[] = [];
  const missingMat = new THREE.MeshBasicMaterial({
    color: '#ef4444',
    transparent: true,
    opacity: 0.42,
    wireframe: true,
  });

  const dummy = new THREE.Object3D();
  for (let i = 0; i < maxSlots; i++) {
    const tier = i < 10 ? 0 : 1;
    const [bx, bz] = baseCoords[i % 10];
    const yBase = 0.14 + tier * 0.88;

    dummy.position.set(bx, yBase + 0.07, bz);
    dummy.rotation.set(0, ((i % 3) - 1) * 0.02, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    slotMatrices.push(dummy.matrix.clone());
    woodInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(bx, yBase + 0.5, bz);
    dummy.updateMatrix();
    blockMatrices.push(dummy.matrix.clone());
    blockInst.setMatrixAt(i, dummy.matrix);

    const ghost = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.74, 0.9), missingMat);
    ghost.position.set(bx, yBase + 0.46, bz);
    ghost.visible = false;
    group.add(ghost);
    missingFrames.push(ghost);
  }
  woodInst.instanceMatrix.needsUpdate = true;
  blockInst.instanceMatrix.needsUpdate = true;
  group.add(woodInst, blockInst);

  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const updateCount = (actual: number, invoice: number) => {
    const safeActual = Math.max(0, Math.min(maxSlots, Math.round(actual)));
    const safeInv = Math.max(0, Math.min(maxSlots, Math.round(invoice)));
    for (let i = 0; i < maxSlots; i++) {
      if (i < safeActual) {
        woodInst.setMatrixAt(i, slotMatrices[i]);
        blockInst.setMatrixAt(i, blockMatrices[i]);
        missingFrames[i].visible = false;
      } else {
        woodInst.setMatrixAt(i, zeroMat);
        blockInst.setMatrixAt(i, zeroMat);
        missingFrames[i].visible = i < safeInv;
      }
    }
    woodInst.instanceMatrix.needsUpdate = true;
    blockInst.instanceMatrix.needsUpdate = true;
  };

  updateCount(17, 20);
  return {
    group,
    roofGroup,
    shutterMesh,
    doorHitMesh,
    doorLedMat,
    interiorLampMat,
    camLedMat,
    woodInst,
    blockInst,
    missingFrames,
    updateCount,
  };
}

/** Build Warehouse #2 (8 rebar steel bundles via InstancedMesh on A-frame racks) */
export function buildWarehouseRebar(): WarehouseRebarRig {
  const group = new THREE.Group();
  group.position.set(1.5, 0, -11.2);

  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(8.2, 0.12, 3.8),
    new THREE.MeshStandardMaterial({ map: createPadTexture('SKLAD #2 • ARMATURA', '#38bdf8'), roughness: 0.86 })
  );
  pad.position.y = 0.06;
  pad.receiveShadow = true;
  group.add(pad);

  const rackMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.45, metalness: 0.72 });
  for (const rx of [-2.4, 0, 2.4]) {
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.35, 0.14), rackMat);
    postL.position.set(rx, 0.72, -1.1);
    const postR = postL.clone();
    postR.position.z = 1.1;
    const beam1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 2.4), rackMat);
    beam1.position.set(rx, 0.48, 0);
    const beam2 = beam1.clone();
    beam2.position.y = 1.05;
    group.add(postL, postR, beam1, beam2);
  }

  const maxBundles = 8;
  const bundleGeo = new THREE.CylinderGeometry(0.22, 0.22, 6.2, 10);
  bundleGeo.rotateZ(Math.PI / 2);
  const bundleInst = new THREE.InstancedMesh(
    bundleGeo,
    new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.34, metalness: 0.84 }),
    maxBundles
  );
  bundleInst.castShadow = true;

  const matrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < maxBundles; i++) {
    const tier = i < 4 ? 0 : 1;
    const slot = i % 4;
    dummy.position.set(0, tier === 0 ? 0.72 : 1.29, -0.78 + slot * 0.52);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    matrices.push(dummy.matrix.clone());
    bundleInst.setMatrixAt(i, dummy.matrix);
  }
  bundleInst.instanceMatrix.needsUpdate = true;
  group.add(bundleInst);

  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  return {
    group,
    bundleInst,
    updateCount: (actual: number) => {
      const n = Math.max(0, Math.min(maxBundles, Math.round(actual)));
      for (let i = 0; i < maxBundles; i++) bundleInst.setMatrixAt(i, i < n ? matrices[i] : zero);
      bundleInst.instanceMatrix.needsUpdate = true;
    },
  };
}

/** Build active masonry construction building at site_work (x=7.2, z=7.6) + CAM-03 pole */
export function buildConstructionBuilding(): { group: THREE.Group; cam3LedMat: THREE.MeshStandardMaterial } {
  const g = new THREE.Group();
  g.position.set(7.2, 0, 7.6);

  const concrete = new THREE.MeshStandardMaterial({ color: '#7c8694', roughness: 0.88 });
  const blockMat = new THREE.MeshStandardMaterial({ map: createGasBlockTexture(), roughness: 0.82 });
  const steelMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.4, metalness: 0.78 });
  const scaffoldMat = new THREE.MeshStandardMaterial({ color: '#c2410c', roughness: 0.5, metalness: 0.45 });
  const plankMat = new THREE.MeshStandardMaterial({ map: createWoodPalletTexture(), roughness: 0.9 });

  const slab = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.36, 7.4), concrete);
  slab.position.y = 0.18;
  slab.receiveShadow = true;
  slab.castShadow = true;
  g.add(slab);

  const addWall = (w: number, h: number, d: number, x: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), blockMat);
    m.position.set(x, 0.36 + h / 2, z);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  };
  addWall(9.6, 2.7, 0.42, 0, 3.1);
  addWall(0.42, 2.5, 6.2, 4.6, 0.0);
  addWall(0.42, 2.1, 4.8, -4.6, 0.7);
  addWall(3.2, 1.85, 0.42, -3.0, -3.1);
  addWall(2.6, 1.35, 0.42, 3.1, -3.1);
  addWall(3.4, 0.65, 0.42, 0.1, -3.1);
  addWall(0.32, 2.2, 3.4, 0.4, 1.3);

  for (const [cx, cz] of [[-4.6, -3.1], [4.6, -3.1], [-4.6, 3.1], [4.6, 3.1], [0.4, 3.1]]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.55, 3.1, 0.55), concrete);
    col.position.set(cx, 1.9, cz);
    col.castShadow = true;
    g.add(col);
    for (const [rx, rz] of [[-0.14, -0.14], [0.14, -0.14], [-0.14, 0.14], [0.14, 0.14]]) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.85, 5), steelMat);
      rod.position.set(cx + rx, 3.82, cz + rz);
      g.add(rod);
    }
  }

  for (const sx of [-4.1, -1.6, 1.4, 4.0]) {
    for (const sz of [-3.65, -4.35]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.6, 6), scaffoldMat);
      pole.position.set(sx, 1.3, sz);
      g.add(pole);
    }
  }
  const deck = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.1, 0.78), plankMat);
  deck.position.set(-0.05, 1.72, -4.0);
  deck.castShadow = true;
  g.add(deck);

  const wipPallet = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.65, 0.9), blockMat);
  wipPallet.position.set(-1.9, 0.68, -0.4);
  wipPallet.castShadow = true;
  g.add(wipPallet);

  const mixerDrum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.38, 0.52, 0.85, 12),
    new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.45, metalness: 0.35 })
  );
  mixerDrum.position.set(-2.5, 1.05, -4.9);
  mixerDrum.rotation.z = 0.52;
  mixerDrum.castShadow = true;
  g.add(mixerDrum);

  // CAM-03 pole standing at world (-4.8, 12.6) -> local (-12.0, 5.0)
  const camPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.13, 9.5, 8),
    new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.35, metalness: 0.8 })
  );
  camPole.position.set(-12.0, 4.75, 5.0);
  g.add(camPole);
  const camBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.45, 0.24, 0.28),
    new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.3 })
  );
  camBox.position.set(-11.8, 9.4, 4.8);
  camBox.rotation.set(0.3, 0.9, 0);
  g.add(camBox);
  const cam3LedMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#ef4444', emissiveIntensity: 2.0 });
  const cam3Led = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), cam3LedMat);
  cam3Led.position.set(-11.55, 9.48, 4.6);
  g.add(cam3Led);

  return { group: g, cam3LedMat };
}

/**
 * Build Bytovka Foreman Office WITH INTERIOR (blueprint desk, CCTV monitor, hard-hat rack,
 * open doorway on north side) + cutaway removable roof + smoking blind spot + CAM-04 pole.
 */
export function buildBytovkaAndSmokeZone(): BytovkaRig {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    map: createCorrugatedMetalTexture('#293c57'),
    roughness: 0.52,
    metalness: 0.42,
  });
  const innerFloorMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.82 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.6, metalness: 0.4 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.4, metalness: 0.3 });
  const woodMat = new THREE.MeshStandardMaterial({ map: createWoodPalletTexture(), roughness: 0.82 });
  const windowMat = new THREE.MeshStandardMaterial({
    color: '#7dd3fc',
    emissive: '#fbbf24',
    emissiveIntensity: 0.12,
    roughness: 0.15,
    metalness: 0.5,
    transparent: true,
    opacity: 0.42,
  });
  const interiorLampMat = new THREE.MeshStandardMaterial({
    color: '#fef3c7',
    emissive: '#fbbf24',
    emissiveIntensity: 0.8,
  });

  // Main foreman room centered at (-11.5, 0, 7.6), size 7.4 x 3.4 x 2.85
  const office = new THREE.Group();
  office.position.set(-11.5, 0, 7.6);
  group.add(office);

  const floor = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.16, 3.6), innerFloorMat);
  floor.position.y = 0.08;
  floor.receiveShadow = true;
  office.add(floor);

  const wallH = 2.75;
  // West & East solid walls
  const westW = new THREE.Mesh(new THREE.BoxGeometry(0.18, wallH, 3.4), bodyMat);
  westW.position.set(-3.61, wallH / 2 + 0.14, 0);
  westW.castShadow = true;
  office.add(westW);
  const eastW = westW.clone();
  eastW.position.x = 3.61;
  office.add(eastW);

  // South wall (facing smoking zone) with wide low window cutout
  const southLow = new THREE.Mesh(new THREE.BoxGeometry(7.4, 1.05, 0.18), bodyMat);
  southLow.position.set(0, 0.66, 1.62);
  southLow.castShadow = true;
  office.add(southLow);
  const southTop = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.55, 0.18), bodyMat);
  southTop.position.set(0, 2.6, 1.62);
  office.add(southTop);
  const southGlass = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.15, 0.06), windowMat);
  southGlass.position.set(0, 1.76, 1.62);
  office.add(southGlass);

  // North wall (z = -1.62) with OPEN doorway at local x = +2.3 (world x = -9.2)!
  const northMain = new THREE.Mesh(new THREE.BoxGeometry(5.1, wallH, 0.18), bodyMat);
  northMain.position.set(-1.15, wallH / 2 + 0.14, -1.62);
  northMain.castShadow = true;
  office.add(northMain);
  const northRight = new THREE.Mesh(new THREE.BoxGeometry(0.8, wallH, 0.18), bodyMat);
  northRight.position.set(3.3, wallH / 2 + 0.14, -1.62);
  office.add(northRight);
  const doorHeader = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.55, 0.2), trimMat);
  doorHeader.position.set(2.15, 2.6, -1.62);
  office.add(doorHeader);
  const northWin = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.95, 0.22), windowMat);
  northWin.position.set(-1.2, 1.75, -1.62);
  office.add(northWin);

  // --- INTERIOR FURNITURE inside Foreman Office ---
  // Foreman's desk + architectural blueprint + glowing CCTV monitor
  const desk = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.76, 0.95), woodMat);
  desk.position.set(-1.6, 0.54, -0.55);
  desk.castShadow = true;
  office.add(desk);

  const blueprint = new THREE.Mesh(
    new THREE.PlaneGeometry(0.95, 0.58),
    new THREE.MeshBasicMaterial({ color: '#0ea5e9' })
  );
  blueprint.rotation.x = -Math.PI / 2;
  blueprint.position.set(-1.95, 0.935, -0.55);
  office.add(blueprint);

  const monitor = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.38, 0.05),
    new THREE.MeshStandardMaterial({ color: '#0f172a', emissive: '#10b981', emissiveIntensity: 1.3 })
  );
  monitor.position.set(-0.98, 1.18, -0.82);
  monitor.rotation.y = -0.25;
  office.add(monitor);

  // Chair
  const chair = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.45, 0.48), roofMat);
  chair.position.set(-1.6, 0.38, 0.32);
  office.add(chair);

  // Metal hard-hat rack along east wall with 3 spare yellow helmets!
  const locker = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.85, 1.45), trimMat);
  locker.position.set(3.22, 1.08, 0.45);
  office.add(locker);
  const spareHatMat = new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.25 });
  for (const hz of [0.05, 0.45, 0.85]) {
    const hat = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.56),
      spareHatMat
    );
    hat.position.set(3.15, 2.02, hz);
    office.add(hat);
  }

  // Cutaway Roof Group
  const roofGroup = new THREE.Group();
  const roof = new THREE.Mesh(new THREE.BoxGeometry(7.85, 0.2, 3.8), roofMat);
  roof.position.y = 2.98;
  roof.castShadow = true;
  roofGroup.add(roof);
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(7.9, 0.16, 3.84),
    new THREE.MeshStandardMaterial({ color: '#10b981', roughness: 0.35 })
  );
  stripe.position.y = 2.86;
  roofGroup.add(stripe);
  const lampStrip = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.06, 0.24), interiorLampMat);
  lampStrip.position.set(-0.4, 2.84, 0);
  roofGroup.add(lampStrip);
  office.add(roofGroup);

  // AC unit on west wall
  const ac = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.55, 0.8), trimMat);
  ac.position.set(-3.84, 2.0, 0);
  office.add(ac);

  // Blind-spot smoking area behind bytovka at (-8.5, 12.0)
  const smoke = new THREE.Group();
  smoke.position.set(-8.5, 0, 12.0);
  group.add(smoke);

  const smokeRing = new THREE.Mesh(
    new THREE.RingGeometry(1.65, 1.9, 32),
    new THREE.MeshBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.32, side: THREE.DoubleSide })
  );
  smokeRing.rotation.x = -Math.PI / 2;
  smokeRing.position.y = 0.03;
  smoke.add(smokeRing);

  const bench = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.1, 0.48), woodMat);
  bench.position.set(-0.6, 0.48, -0.9);
  bench.castShadow = true;
  smoke.add(bench);
  for (const lx of [-1.3, 0.1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.46, 0.42), roofMat);
    leg.position.set(lx, 0.23, -0.9);
    smoke.add(leg);
  }
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.28, 0.82, 12),
    new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.55, metalness: 0.4 })
  );
  barrel.position.set(0.85, 0.41, -0.75);
  barrel.castShadow = true;
  smoke.add(barrel);

  // CAM-04 pole watching bytovka + smoking zone at (-3.2, 14.2)
  const cam4Pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.11, 6.2, 8),
    new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.35, metalness: 0.8 })
  );
  cam4Pole.position.set(-3.2, 3.1, 14.2);
  group.add(cam4Pole);
  const cam4LedMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#ef4444', emissiveIntensity: 2.0 });
  const cam4Led = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), cam4LedMat);
  cam4Led.position.set(-3.35, 6.18, 13.98);
  group.add(cam4Led);

  return { group, roofGroup, windowMat, interiorLampMat, cam4LedMat };
}

/** Build KPP guard booth (with interior desk), CLICKABLE barrier gate, and CAM-01 pole */
export function buildKppGate(): KppRig {
  const group = new THREE.Group();

  const wallMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.5, metalness: 0.35 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.45, metalness: 0.5 });
  const windowMat = new THREE.MeshStandardMaterial({
    color: '#7dd3fc',
    emissive: '#fbbf24',
    emissiveIntensity: 0.18,
    roughness: 0.15,
    transparent: true,
    opacity: 0.45,
  });

  // Guard booth north of road at (10.8, -9.8) with interior desk & security monitor
  const booth = new THREE.Group();
  booth.position.set(10.8, 0, -9.8);
  const lower = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.05, 2.4), wallMat);
  lower.position.y = 0.525;
  lower.castShadow = true;
  lower.receiveShadow = true;
  booth.add(lower);

  for (const [px, pz] of [[-1.22, -1.12], [1.22, -1.12], [-1.22, 1.12], [1.22, 1.12]]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.45, 0.16), wallMat);
    col.position.set(px, 1.75, pz);
    booth.add(col);
  }
  const glassWrap = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.25, 2.3), windowMat);
  glassWrap.position.y = 1.68;
  booth.add(glassWrap);

  // Guard interior desk + glowing monitor
  const gDesk = new THREE.Mesh(
    new THREE.BoxGeometry(1.6, 0.12, 0.65),
    new THREE.MeshStandardMaterial({ map: createWoodPalletTexture(), roughness: 0.8 })
  );
  gDesk.position.set(0, 0.96, 0.55);
  booth.add(gDesk);
  const gMon = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.35, 0.05),
    new THREE.MeshStandardMaterial({ color: '#0f172a', emissive: '#38bdf8', emissiveIntensity: 1.5 })
  );
  gMon.position.set(0, 1.24, 0.68);
  booth.add(gMon);

  const roofMesh = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.22, 3.0), roofMat);
  roofMesh.position.y = 2.55;
  roofMesh.castShadow = true;
  booth.add(roofMesh);
  group.add(booth);

  // Barrier pedestal & swinging arm at x=10.2, z=-6.0
  const post = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 1.2, 0.5),
    new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.4, metalness: 0.3 })
  );
  post.position.set(10.2, 0.6, -8.35);
  post.castShadow = true;
  group.add(post);

  const barrierLedMat = new THREE.MeshStandardMaterial({
    color: '#10b981',
    emissive: '#10b981',
    emissiveIntensity: 2.0,
  });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), barrierLedMat);
  led.position.set(10.2, 1.32, -8.35);
  group.add(led);

  const barrierPivot = new THREE.Group();
  barrierPivot.position.set(10.2, 1.0, -8.18);
  const arm = new THREE.Mesh(
    new THREE.BoxGeometry(0.13, 0.13, 4.9),
    new THREE.MeshStandardMaterial({ map: createBarrierArmTexture(), roughness: 0.35 })
  );
  arm.position.set(0, 0, 2.45);
  arm.castShadow = true;
  barrierPivot.add(arm);
  group.add(barrierPivot);

  // Generous clickable hit box for KPP barrier gate
  const barrierHitMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 2.4, 5.4),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  barrierHitMesh.position.set(10.2, 1.2, -5.85);
  barrierHitMesh.userData.interactive = 'kpp_barrier';
  group.add(barrierHitMesh);

  // CAM-01 IP Camera Pole at (16.4, -10.8)
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.15, 7.6, 10),
    new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.35, metalness: 0.8 })
  );
  pole.position.set(16.4, 3.8, -10.8);
  pole.castShadow = true;
  group.add(pole);

  const camBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.28, 0.32),
    new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.3, metalness: 0.4 })
  );
  camBody.position.set(16.1, 7.45, -10.5);
  camBody.rotation.set(0, -0.65, 0.25);
  group.add(camBody);

  const camLedMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#ef4444', emissiveIntensity: 2.0 });
  const camLed = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), camLedMat);
  camLed.position.set(15.85, 7.55, -10.3);
  group.add(camLed);

  return { group, roofMesh, barrierPivot, barrierHitMesh, barrierLedMat, windowMat, camLedMat };
}

/** Build 4 zero-shadow-cost volumetric floodlight masts for Night Mode */
export function buildFloodlightMasts(): { group: THREE.Group; rig: FloodlightRig } {
  const group = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.4, metalness: 0.78 });
  const housingMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.5, metalness: 0.6 });
  const coneAlpha = createConeAlphaTexture();
  const poolTex = createRadialGlowTexture('rgba(224, 242, 254, 0.62)', 'rgba(224, 242, 254, 0.0)');

  const lampMats: THREE.MeshStandardMaterial[] = [];
  const coneMats: THREE.MeshBasicMaterial[] = [];
  const groundPoolMats: THREE.MeshBasicMaterial[] = [];

  const configs: Array<{ pos: [number, number]; target: [number, number] }> = [
    { pos: [-17.4, -12.6], target: [-10.5, -3.2] },
    { pos: [14.6, -12.8], target: [9.0, -5.8] },
    { pos: [-17.4, 12.8], target: [-9.5, 9.8] },
    { pos: [15.4, 12.8], target: [7.5, 6.8] },
  ];

  for (const cfg of configs) {
    const [px, pz] = cfg.pos;
    const [tx, tz] = cfg.target;
    const mastH = 10.2;

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.18, mastH, 8), poleMat);
    pole.position.set(px, mastH / 2, pz);
    pole.castShadow = true;
    group.add(pole);

    const head = new THREE.Group();
    head.position.set(px, mastH, pz);
    head.lookAt(tx, 0, tz);
    group.add(head);
    head.add(new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.36, 0.35), housingMat));

    const lampMat = new THREE.MeshStandardMaterial({
      color: '#e0f2fe',
      emissive: '#bae6fd',
      emissiveIntensity: 0.05,
      roughness: 0.2,
    });
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(1.02, 0.26), lampMat);
    lens.position.z = 0.185;
    head.add(lens);
    lampMats.push(lampMat);

    const start = new THREE.Vector3(px, mastH - 0.1, pz);
    const end = new THREE.Vector3(tx, 0.08, tz);
    const dist = start.distanceTo(end);
    const coneGeo = new THREE.ConeGeometry(4.4, dist, 20, 1, true);
    coneGeo.translate(0, -dist / 2, 0);
    const coneMat = new THREE.MeshBasicMaterial({
      color: '#bae6fd',
      alphaMap: coneAlpha,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.copy(start);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), end.clone().sub(start).normalize());
    group.add(cone);
    coneMats.push(coneMat);

    const poolMat = new THREE.MeshBasicMaterial({
      map: poolTex,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 11.5), poolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(tx, 0.04, tz);
    group.add(pool);
    groundPoolMats.push(poolMat);
  }

  return { group, rig: { lampMats, coneMats, groundPoolMats } };
}

/** Build perimeter fence, hazard jersey barriers (InstancedMesh), and architectural trees */
export function buildPerimeterAndProps(): THREE.Group {
  const g = new THREE.Group();

  const hazardMat = new THREE.MeshStandardMaterial({ map: createHazardStripeTexture(), roughness: 0.65, metalness: 0.1 });
  const barrierPositions: Array<[number, number, number]> = [
    [-15.5, -13.8, 0], [-12.2, -13.8, 0], [-8.9, -13.8, 0], [-5.6, -13.8, 0],
    [7.2, -13.8, 0], [10.5, -13.8, 0],
    [-18.6, -9.5, Math.PI / 2], [-18.6, -5.8, Math.PI / 2], [-18.6, -2.1, Math.PI / 2],
    [-18.6, 1.6, Math.PI / 2], [-18.6, 5.3, Math.PI / 2], [-18.6, 9.0, Math.PI / 2],
    [-15.0, 14.1, 0], [-11.4, 14.1, 0], [-4.5, 14.1, 0], [-0.9, 14.1, 0],
    [2.7, 14.1, 0], [6.3, 14.1, 0], [9.9, 14.1, 0], [13.5, 14.1, 0],
    [16.2, 1.0, Math.PI / 2], [16.2, 4.6, Math.PI / 2], [16.2, 8.2, Math.PI / 2], [16.2, 11.8, Math.PI / 2],
  ];
  const barInst = new THREE.InstancedMesh(new THREE.BoxGeometry(2.8, 0.78, 0.42), hazardMat, barrierPositions.length);
  barInst.castShadow = true;
  barInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  barrierPositions.forEach(([x, z, ry], i) => {
    dummy.position.set(x, 0.39, z);
    dummy.rotation.set(0, ry, 0);
    dummy.updateMatrix();
    barInst.setMatrixAt(i, dummy.matrix);
  });
  barInst.instanceMatrix.needsUpdate = true;
  g.add(barInst);

  const fenceMat = new THREE.MeshStandardMaterial({
    color: '#334155', roughness: 0.7, metalness: 0.4, transparent: true, opacity: 0.35,
  });
  const addFence = (w: number, d: number, x: number, z: number) => {
    const f = new THREE.Mesh(new THREE.BoxGeometry(w, 1.85, d), fenceMat);
    f.position.set(x, 0.95, z);
    g.add(f);
  };
  addFence(35.0, 0.08, -1.2, -14.1);
  addFence(35.0, 0.08, -1.2, 14.4);
  addFence(0.08, 28.5, -18.9, 0.15);
  addFence(0.08, 15.2, 16.5, 6.8);
  addFence(0.08, 4.6, 16.5, -11.8);

  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5c4632', roughness: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: '#2f5e46', roughness: 0.82 });
  for (const [tx, tz, sc] of [
    [-22.2, -11.5, 1.1], [-21.8, 1.2, 0.9], [-22.0, 12.2, 1.25],
    [-12.0, 17.5, 0.95], [4.0, -17.2, 1.15], [19.5, 9.8, 1.05], [19.8, -13.6, 0.92],
  ] as Array<[number, number, number]>) {
    const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * sc, 0.25 * sc, 1.8 * sc, 6), trunkMat);
    tr.position.set(tx, 0.9 * sc, tz);
    tr.castShadow = true;
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(1.45 * sc, 0), leafMat);
    crown.position.set(tx, 2.7 * sc, tz);
    crown.castShadow = true;
    g.add(tr, crown);
  }

  return g;
}
