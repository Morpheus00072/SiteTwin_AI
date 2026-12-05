import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { WorkerState } from '../types/contract';
import { createGasBlockTexture } from './textures';

const sharedBlockTex = (() => {
  let tex: THREE.CanvasTexture | null = null;
  return () => {
    if (!tex) tex = createGasBlockTexture();
    return tex;
  };
})();

export class WorkerRig {
  public readonly id: string;
  public readonly root: THREE.Group;
  public readonly hitMesh: THREE.Mesh;

  private readonly bodyGroup: THREE.Group;
  private readonly leftLeg: THREE.Mesh;
  private readonly rightLeg: THREE.Mesh;
  private readonly leftArm: THREE.Mesh;
  private readonly rightArm: THREE.Mesh;
  private readonly helmetGroup: THREE.Group;
  private readonly phoneProp: THREE.Mesh;
  private readonly palletProp: THREE.Mesh;
  private readonly ringMesh: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;

  private readonly labelObj: CSS2DObject;
  private readonly thoughtEl: HTMLDivElement;
  private readonly pillEl: HTMLDivElement;

  private targetX = 0;
  private targetZ = 0;
  private targetRotY = 0;
  private animPhase = 0;
  private currentState: WorkerState;

  constructor(initial: WorkerState, onSelect: (id: string) => void) {
    this.id = initial.id;
    this.currentState = initial;
    this.targetX = initial.x;
    this.targetZ = initial.z;
    this.targetRotY = initial.rot_y;

    this.root = new THREE.Group();
    this.root.position.set(initial.x, 0, initial.z);
    this.root.userData.workerId = initial.id;

    // Ground selection / violation halo ring
    this.ringMat = new THREE.MeshBasicMaterial({
      color: initial.id === 'azamat' ? '#10b981' : '#38bdf8',
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ringMesh = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.58, 24), this.ringMat);
    this.ringMesh.rotation.x = -Math.PI / 2;
    this.ringMesh.position.y = 0.04;
    this.root.add(this.ringMesh);

    // Subtle soft contact shadow disc
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.42, 16),
      new THREE.MeshBasicMaterial({ color: '#020617', transparent: true, opacity: 0.36, depthWrite: false })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.025;
    this.root.add(shadowDisc);

    this.bodyGroup = new THREE.Group();
    this.root.add(this.bodyGroup);

    const isForeman = initial.id === 'azamat';
    const vestColor = isForeman
      ? '#0284c7'
      : initial.id === 'bakyt'
      ? '#f97316'
      : initial.id === 'erlan'
      ? '#eab308'
      : '#84cc16';
    const helmetColor = isForeman ? '#f8fafc' : '#facc15';

    const pantsMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.85 });
    const bootMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.7 });
    const vestMat = new THREE.MeshStandardMaterial({ color: vestColor, roughness: 0.55, metalness: 0.08 });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      emissive: '#94a3b8',
      emissiveIntensity: 0.35,
      roughness: 0.2,
      metalness: 0.8,
    });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#d8a47f', roughness: 0.72 });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#1c1917', roughness: 0.88 });

    // Legs (pivoted at hips y=0.78)
    const legGeo = new THREE.BoxGeometry(0.17, 0.72, 0.19);
    legGeo.translate(0, -0.36, 0);
    this.leftLeg = new THREE.Mesh(legGeo, pantsMat);
    this.leftLeg.position.set(-0.11, 0.76, 0);
    this.leftLeg.castShadow = true;
    const bootL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.26), bootMat);
    bootL.position.set(0, -0.7, 0.03);
    this.leftLeg.add(bootL);

    this.rightLeg = new THREE.Mesh(legGeo, pantsMat);
    this.rightLeg.position.set(0.11, 0.76, 0);
    this.rightLeg.castShadow = true;
    const bootR = bootL.clone();
    this.rightLeg.add(bootR);
    this.bodyGroup.add(this.leftLeg, this.rightLeg);

    // Torso (safety vest + dual reflective horizontal stripes)
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.68, 0.28), vestMat);
    torso.position.y = 1.12;
    torso.castShadow = true;
    this.bodyGroup.add(torso);

    for (const sy of [0.95, 1.18]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.06, 0.30), stripeMat);
      strip.position.y = sy;
      this.bodyGroup.add(strip);
    }

    // Arms (pivoted at shoulders y=1.40)
    const armGeo = new THREE.BoxGeometry(0.14, 0.58, 0.15);
    armGeo.translate(0, -0.26, 0);
    const sleeveMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.75 });
    this.leftArm = new THREE.Mesh(armGeo, sleeveMat);
    this.leftArm.position.set(-0.32, 1.40, 0);
    this.leftArm.castShadow = true;
    const handL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), skinMat);
    handL.position.set(0, -0.56, 0);
    this.leftArm.add(handL);

    this.rightArm = new THREE.Mesh(armGeo, sleeveMat);
    this.rightArm.position.set(0.32, 1.40, 0);
    this.rightArm.castShadow = true;
    const handR = handL.clone();
    this.rightArm.add(handR);
    this.bodyGroup.add(this.leftArm, this.rightArm);

    // Glowing tiny smartphone prop attached to right hand
    this.phoneProp = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.14, 0.025),
      new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#38bdf8',
        emissiveIntensity: 1.8,
      })
    );
    this.phoneProp.position.set(-0.04, -0.58, 0.12);
    this.phoneProp.rotation.x = -0.5;
    this.phoneProp.visible = false;
    this.rightArm.add(this.phoneProp);

    // Carried gas-block pallet prop (shown during STEAL_PALLET or CV transfer)
    this.palletProp = new THREE.Mesh(
      new THREE.BoxGeometry(0.58, 0.42, 0.48),
      new THREE.MeshStandardMaterial({ map: sharedBlockTex(), roughness: 0.8 })
    );
    this.palletProp.position.set(0, 1.15, 0.48);
    this.palletProp.castShadow = true;
    this.palletProp.visible = false;
    this.bodyGroup.add(this.palletProp);

    // Head + Hair
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.20, 14, 12), skinMat);
    head.position.y = 1.68;
    head.castShadow = true;
    this.bodyGroup.add(head);

    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.205, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.54),
      hairMat
    );
    hair.position.y = 1.69;
    this.bodyGroup.add(hair);

    // Separate detachable 3D Hard Hat (каска)
    this.helmetGroup = new THREE.Group();
    this.helmetGroup.position.y = 1.72;
    const helmetMat = new THREE.MeshStandardMaterial({
      color: helmetColor,
      roughness: 0.25,
      metalness: 0.12,
    });
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.235, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
      helmetMat
    );
    dome.castShadow = true;
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.28, 0.035, 14), helmetMat);
    brim.position.set(0, 0.01, 0.03);
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.34), helmetMat);
    ridge.position.set(0, 0.20, 0);
    this.helmetGroup.add(dome, brim, ridge);
    this.bodyGroup.add(this.helmetGroup);

    // Generous invisible hit cylinder for effortless raycast clicking
    this.hitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.55, 2.2, 8),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.hitMesh.position.y = 1.1;
    this.hitMesh.userData.workerId = initial.id;
    this.root.add(this.hitMesh);

    // Compact CSS2D floating thought bubble + clickable name pill
    const wrap = document.createElement('div');
    wrap.className = 'worker-label-wrap';

    this.thoughtEl = document.createElement('div');
    this.thoughtEl.className = 'worker-thought';
    wrap.appendChild(this.thoughtEl);

    this.pillEl = document.createElement('div');
    this.pillEl.className = 'worker-pill';
    this.pillEl.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onSelect(this.id);
    });
    wrap.appendChild(this.pillEl);

    this.labelObj = new CSS2DObject(wrap);
    this.labelObj.position.set(0, 2.48, 0);
    this.root.add(this.labelObj);

    this.syncState(initial, true, true);
  }

  public syncState(state: WorkerState, showThoughts: boolean, isSelected: boolean): void {
    this.currentState = state;
    this.targetX = state.x;
    this.targetZ = state.z;
    this.targetRotY = state.rot_y;

    this.helmetGroup.visible = state.helmet;
    this.phoneProp.visible = state.action === 'USE_PHONE';
    this.palletProp.visible = state.carrying_pallet;

    const isAlert = !state.helmet || state.action === 'STEAL_PALLET';
    const isForeman = state.id === 'azamat';

    this.thoughtEl.style.display = showThoughts && state.thought ? 'block' : 'none';
    this.thoughtEl.textContent = state.thought;
    this.thoughtEl.className = `worker-thought${
      isAlert ? ' alert' : isForeman ? ' foreman' : ''
    }`;

    const manualTag = state.manual_control ? '🎮 ' : '';
    const helmetBadge = state.helmet ? '' : ' ⚠ БЕЗ КАСКИ';
    this.pillEl.textContent = `${manualTag}${state.name}${helmetBadge}`;
    this.pillEl.className = `worker-pill${state.helmet ? '' : ' no-helmet'}`;

    if (state.manual_control) {
      this.ringMat.color.set('#38bdf8');
      this.ringMat.opacity = 0.98;
    } else if (isSelected) {
      this.ringMat.color.set('#34d399');
      this.ringMat.opacity = 0.95;
    } else if (isAlert) {
      this.ringMat.color.set('#ef4444');
      this.ringMat.opacity = 0.85;
    } else if (state.action === 'SMOKE_BREAK' || state.action === 'USE_PHONE') {
      this.ringMat.color.set('#f59e0b');
      this.ringMat.opacity = 0.65;
    } else {
      this.ringMat.color.set(isForeman ? '#10b981' : '#38bdf8');
      this.ringMat.opacity = 0.4;
    }
  }

  public setVisible(v: boolean): void {
    this.root.visible = v;
    this.labelObj.visible = v;
  }

  public update(dt: number, elapsed: number, isSelected: boolean): void {
    // Smooth positional interpolation for silky 60 FPS from 5 Hz WebSocket
    const k = Math.min(1, dt * 7.5);
    const dx = this.targetX - this.root.position.x;
    const dz = this.targetZ - this.root.position.z;
    const moveDist = Math.hypot(dx, dz);

    this.root.position.x += dx * k;
    this.root.position.z += dz * k;

    // Shortest-angle yaw lerp
    const desiredRot = moveDist > 0.08 ? Math.atan2(dx, dz) : this.targetRotY;
    let diff = desiredRot - this.bodyGroup.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.bodyGroup.rotation.y += diff * Math.min(1, dt * 9);

    const walking = this.currentState.moving || moveDist > 0.14;
    if (walking) {
      this.animPhase += dt * 9.5;
      const swing = Math.sin(this.animPhase) * 0.62;
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      if (this.currentState.carrying_pallet) {
        this.leftArm.rotation.x = -1.05;
        this.rightArm.rotation.x = -1.05;
      } else {
        this.leftArm.rotation.x = -swing * 0.85;
        this.rightArm.rotation.x = swing * 0.85;
      }
      this.bodyGroup.position.y = Math.abs(Math.sin(this.animPhase)) * 0.045;
    } else {
      this.leftLeg.rotation.x *= 0.85;
      this.rightLeg.rotation.x *= 0.85;
      this.bodyGroup.position.y = Math.sin(elapsed * 2.2 + this.targetX) * 0.015;

      if (this.currentState.carrying_pallet) {
        this.leftArm.rotation.x = -1.05;
        this.rightArm.rotation.x = -1.05;
      } else if (this.currentState.action === 'USE_PHONE') {
        this.rightArm.rotation.x = -0.95;
        this.leftArm.rotation.x = -0.35;
      } else if (this.currentState.action === 'WORK_SITE') {
        this.rightArm.rotation.x = -0.55 + Math.sin(elapsed * 5.2) * 0.35;
        this.leftArm.rotation.x = -0.35 + Math.cos(elapsed * 5.2) * 0.2;
      } else {
        this.leftArm.rotation.x *= 0.85;
        this.rightArm.rotation.x *= 0.85;
      }
    }

    // Ring pulse when selected or violating safety
    const pulse =
      isSelected || !this.currentState.helmet || this.currentState.action === 'STEAL_PALLET'
        ? 1 + 0.16 * Math.sin(elapsed * 6.0)
        : 1;
    this.ringMesh.scale.setScalar(pulse);
  }

  public getPosition(): THREE.Vector3 {
    return this.root.position;
  }

  public dispose(): void {
    this.labelObj.element.remove();
  }
}
