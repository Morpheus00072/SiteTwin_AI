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

const MAX_WALK_SPEED = 4.6;

export class WorkerRig {
  public readonly id: string;
  public readonly root: THREE.Group;
  public readonly hitMesh: THREE.Mesh;

  private readonly bodyGroup: THREE.Group;
  private readonly leftLeg: THREE.Group;
  private readonly rightLeg: THREE.Group;
  private readonly leftKnee: THREE.Group;
  private readonly rightKnee: THREE.Group;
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
  private velX = 0;
  private velZ = 0;
  private walkBlend = 0;
  private idleArmL = 0;
  private idleArmR = 0;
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
    this.bodyGroup.rotation.order = 'YXZ'; // yaw first, lean/sway relative to facing
    this.bodyGroup.rotation.y = initial.rot_y;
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

    // Two-segment legs (thigh + shin with a real knee joint)
    const makeLeg = (x: number): { hip: THREE.Group; knee: THREE.Group } => {
      const hip = new THREE.Group();
      hip.position.set(x, 0.8, 0);
      const thighGeo = new THREE.BoxGeometry(0.18, 0.4, 0.2);
      thighGeo.translate(0, -0.2, 0);
      const thigh = new THREE.Mesh(thighGeo, pantsMat);
      thigh.castShadow = true;
      hip.add(thigh);
      const knee = new THREE.Group();
      knee.position.set(0, -0.4, 0);
      const shinGeo = new THREE.BoxGeometry(0.16, 0.38, 0.18);
      shinGeo.translate(0, -0.19, 0);
      const shin = new THREE.Mesh(shinGeo, pantsMat);
      shin.castShadow = true;
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.27), bootMat);
      boot.position.set(0, -0.36, 0.04);
      knee.add(shin, boot);
      hip.add(knee);
      return { hip, knee };
    };
    const legL = makeLeg(-0.11);
    const legR = makeLeg(0.11);
    this.leftLeg = legL.hip;
    this.leftKnee = legL.knee;
    this.rightLeg = legR.hip;
    this.rightKnee = legR.knee;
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
    const st = this.currentState;
    const pos = this.root.position;
    const dx = this.targetX - pos.x;
    const dz = this.targetZ - pos.z;
    const dist = Math.hypot(dx, dz);

    // 1) Constant-speed pursuit of the server position with a smoothed velocity:
    //    no stop-and-go from network updates and no jitter on tiny corrections.
    if (dist > 6) {
      pos.x = this.targetX;
      pos.z = this.targetZ;
      this.velX = 0;
      this.velZ = 0;
    } else {
      let desVX = 0;
      let desVZ = 0;
      if (dist > 0.04) {
        const desSpeed = Math.min(MAX_WALK_SPEED, dist * 4.2);
        desVX = (dx / dist) * desSpeed;
        desVZ = (dz / dist) * desSpeed;
      }
      const a = Math.min(1, dt * 9);
      this.velX += (desVX - this.velX) * a;
      this.velZ += (desVZ - this.velZ) * a;
      pos.x += this.velX * dt;
      pos.z += this.velZ * dt;
    }
    const speed = Math.hypot(this.velX, this.velZ);

    // 2) Yaw follows the real movement direction and never snaps at rest
    let desiredYaw = this.bodyGroup.rotation.y;
    let yawRate = 2.2;
    if (speed > 0.35) {
      desiredYaw = Math.atan2(this.velX, this.velZ);
      yawRate = 10;
    } else if (!st.moving) {
      desiredYaw = this.targetRotY;
    }
    let diff = desiredYaw - this.bodyGroup.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.bodyGroup.rotation.y += diff * Math.min(1, dt * yawRate);

    // 3) Gait: step phase is proportional to ground speed, so feet do not skate
    this.walkBlend += ((speed > 0.3 ? 1 : 0) - this.walkBlend) * Math.min(1, dt * 9);
    const wb = this.walkBlend;
    if (speed > 0.12) this.animPhase = (this.animPhase + dt * 4.2 * speed) % (Math.PI * 2);
    const ph = this.animPhase;
    const sp = Math.min(1.25, speed / 2.6);
    const hipAmp = 0.62 * Math.min(1, 0.45 + sp * 0.55);
    const hipL = Math.sin(ph) * hipAmp * wb;
    const hipR = -hipL;
    this.leftLeg.rotation.x = hipL;
    this.rightLeg.rotation.x = hipR;
    // knee flexes while the leg swings forward
    this.leftKnee.rotation.x = (Math.max(0, -Math.cos(ph)) * 0.95 + 0.05) * wb;
    this.rightKnee.rotation.x = (Math.max(0, Math.cos(ph)) * 0.95 + 0.05) * wb;

    // torso: slight forward lean, hip sway and vertical bounce at mid-stance
    this.bodyGroup.rotation.x = 0.07 * wb * sp;
    this.bodyGroup.rotation.z = Math.sin(ph) * 0.035 * wb;
    this.bodyGroup.position.y =
      Math.abs(Math.cos(ph)) * 0.04 * wb + Math.sin(elapsed * 2.2 + this.targetX) * 0.012 * (1 - wb);

    // 4) Arms: smoothly blend between action pose and opposite-to-leg swing
    let idleL = 0;
    let idleR = 0;
    if (st.carrying_pallet) {
      idleL = -1.05;
      idleR = -1.05;
    } else if (st.action === 'USE_PHONE') {
      idleR = -0.95;
      idleL = -0.35;
    } else if (st.action === 'WORK_SITE' && wb < 0.2) {
      idleR = -0.55 + Math.sin(elapsed * 5.2) * 0.35;
      idleL = -0.35 + Math.cos(elapsed * 5.2) * 0.2;
    }
    const ak = Math.min(1, dt * 12);
    this.idleArmL += (idleL - this.idleArmL) * ak;
    this.idleArmR += (idleR - this.idleArmR) * ak;
    const swingL = st.carrying_pallet ? -1.05 : -hipL * 0.85;
    const swingR = st.carrying_pallet ? -1.05 : -hipR * 0.85;
    this.leftArm.rotation.x = this.idleArmL * (1 - wb) + swingL * wb;
    this.rightArm.rotation.x = this.idleArmR * (1 - wb) + swingR * wb;

    // Ring pulse when selected or violating safety
    const pulse =
      isSelected || !st.helmet || st.action === 'STEAL_PALLET' ? 1 + 0.16 * Math.sin(elapsed * 6.0) : 1;
    this.ringMesh.scale.setScalar(pulse);
  }

  public getPosition(): THREE.Vector3 {
    return this.root.position;
  }

  public getState(): WorkerState {
    return this.currentState;
  }

  public dispose(): void {
    this.labelObj.element.remove();
  }
}
