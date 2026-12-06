import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import {
  AlertItem,
  CameraId,
  CameraMode,
  CustomTwinObject,
  CvFrame,
  HeatmapState,
  SCAN_ROLE_META,
  ScanRoleType,
  WorldSnapshot,
} from '../types/contract';
import {
  buildBytovkaAndSmokeZone,
  buildConstructionBuilding,
  buildFloodlightMasts,
  buildKamazTruck,
  buildKppGate,
  buildPerimeterAndProps,
  buildTowerCrane,
  buildWarehousePallets,
  buildWarehouseRebar,
  BytovkaRig,
  FloodlightRig,
  KamazRig,
  KppRig,
  TowerCraneRig,
  WarehousePalletsRig,
  WarehouseRebarRig,
} from './assets';
import {
  createAsphaltRoadTexture,
  createConcreteSiteTexture,
  createContactShadowTexture,
  createRadialGlowTexture,
} from './textures';
import { WorkerRig } from './workerMesh';

export type RoofMode = 'auto' | 'open' | 'closed';
export type DetectionMode = 'off' | 'cctv' | 'all';

interface DetectionItem {
  corners: THREE.Vector3[];
  label: string;
  color: string;
  kind: 'person' | 'object';
  dashed?: boolean;
  minLabelW?: number;
}
export type InteractiveObjectId = 'kpp_barrier' | 'warehouse_door';

interface BeaconEntry {
  id: string;
  group: THREE.Group;
  pillarMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  resolvedAt: number | null;
}

interface CamConfig {
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

const FREE_DEFAULT: CamConfig = {
  pos: [21.5, 20.0, 22.5],
  target: [-0.4, 1.0, 0.2],
  fov: 42,
};

const FIXED_CAM_CONFIGS: Record<CameraId, CamConfig> = {
  cam1: { pos: [15.75, 7.25, -10.15], target: [8.4, 1.1, -4.4], fov: 48 },
  cam2: { pos: [-15.65, 3.52, -10.05], target: [-9.8, 0.85, -5.0], fov: 62 },
  cam3: { pos: [-4.5, 9.25, 12.2], target: [5.4, 1.3, 4.6], fov: 48 },
  cam4: { pos: [-3.35, 6.05, 13.85], target: [-10.4, 1.0, 9.1], fov: 52 },
};

const CAM_ORDER: CameraId[] = ['cam1', 'cam2', 'cam3', 'cam4'];

export interface SiteSceneCallbacks {
  onSelectWorker: (id: string) => void;
  onToggleObject: (obj: InteractiveObjectId) => void;
  onGroundClick: (x: number, z: number) => void;
  onFpsUpdate?: (fps: number) => void;
}

export class SiteScene {
  private readonly container: HTMLElement;
  private readonly callbacks: SiteSceneCallbacks;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly fixedCams: Record<CameraId, THREE.PerspectiveCamera>;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly labelRenderer: CSS2DRenderer;
  private readonly controls: OrbitControls;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly envRT: THREE.WebGLRenderTarget;

  private readonly hemiLight: THREE.HemisphereLight;
  private readonly dirLight: THREE.DirectionalLight;
  private readonly whIndoorLight: THREE.PointLight;
  private readonly fog: THREE.FogExp2;

  private readonly daySky = new THREE.Color('#132238');
  private readonly nightSky = new THREE.Color('#040811');
  private readonly daySun = new THREE.Color('#fff4e0');
  private readonly nightMoon = new THREE.Color('#6ea8fe');
  private readonly curSky = new THREE.Color('#132238');

  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly siteGroundMat: THREE.MeshStandardMaterial;
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private readonly craneRig: TowerCraneRig;
  private readonly kamazRig: KamazRig;
  private readonly wh1Rig: WarehousePalletsRig;
  private readonly wh2Rig: WarehouseRebarRig;
  private readonly bytRig: BytovkaRig;
  private readonly kppRig: KppRig;
  private readonly floodRig: FloodlightRig;
  private readonly cam3LedMat: THREE.MeshStandardMaterial;

  private readonly rainLines: THREE.LineSegments;
  private readonly rainPositions: Float32Array;
  private readonly rainMat: THREE.LineBasicMaterial;

  private readonly heatmapGroup: THREE.Group;
  private readonly heatSpots: Record<keyof HeatmapState, { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }>;

  private readonly scoldLine: THREE.Line;
  private readonly scoldLineMat: THREE.LineDashedMaterial;
  private readonly dominoLine: THREE.Line;
  private readonly dominoLineMat: THREE.LineDashedMaterial;

  // Animated RTS click-to-move ring marker on ground
  private readonly moveMarker: THREE.Mesh;
  private readonly moveMarkerMat: THREE.MeshBasicMaterial;
  private moveMarkerLife = 0;

  private readonly workers = new Map<string, WorkerRig>();
  private readonly beacons = new Map<string, BeaconEntry>();
  private readonly zoneLabels: CSS2DObject[] = [];
  private readonly customGroup = new THREE.Group();
  private customLabels: CSS2DObject[] = [];
  private customSig = '';

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private pointerDownPos = { x: 0, y: 0 };
  private ptzDragging = false;
  private ptzYaw = 0;
  private ptzPitch = 0;

  private rafId = 0;
  private lastTime = performance.now();
  private elapsed = 0;
  private fpsFrames = 0;
  private fpsLastCheck = performance.now();

  private cameraMode: CameraMode = 'free';
  private roofMode: RoofMode = 'auto';
  private nightFactor = 0;
  private targetNight = 0;
  private rainFactor = 0;
  private targetRain = 0;
  private showHeatmap = false;
  private showThoughts = true;
  private selectedWorkerId: string | null = null;
  private manualActive = false;

  private currentTruckX = 14.0;
  private targetTruckX = 14.0;
  private targetBarrierAngle = 0;
  private targetShutterScale = 0.08; // 0.08 = open, 1.0 = closed
  private targetCraneAngle = 1.24;
  private targetTrolleyPos = 0.65;
  private targetHookDepth = 0.35;
  private dominoActive = true;
  private currentSnapshot: WorldSnapshot | null = null;

  private flyGoalPos: THREE.Vector3 | null = null;
  private flyGoalTarget: THREE.Vector3 | null = null;

  // Synchronous capture queue (supports capturing from a specific CCTV camera!)
  private captureQueue: Array<{ camId?: CameraId; resolve: (dataUrl: string) => void }> = [];

  // 2x2 NVR Quad-View thumbnail canvases (round-robin 1 cam every 125ms -> ~0 FPS overhead)
  private quadTargets: Partial<Record<CameraId, HTMLCanvasElement | null>> | null = null;
  private quadNextIdx = 0;
  private quadLastRender = 0;

  // AI detection boxes overlay (YOLO-style rectangles around people & objects)
  private overlayCanvas!: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D | null = null;
  private overlayDpr = 1;
  private detectMode: DetectionMode = 'cctv';

  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: SiteSceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);

    this.scene = new THREE.Scene();
    this.scene.background = this.curSky;
    this.fog = new THREE.FogExp2('#132238', 0.011);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(FREE_DEFAULT.fov, w / h, 0.25, 180);
    this.camera.position.set(...FREE_DEFAULT.pos);

    // Pre-allocated virtual IP cameras for Quad-View NVR & Telegram snapshots
    this.fixedCams = {
      cam1: this.makeFixedCam('cam1', 16 / 10),
      cam2: this.makeFixedCam('cam2', 16 / 10),
      cam3: this.makeFixedCam('cam3', 16 / 10),
      cam4: this.makeFixedCam('cam4', 16 / 10),
    };

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // Transparent 2D overlay for AI detection rectangles (drawn above WebGL, below HTML labels)
    this.overlayCanvas = document.createElement('canvas');
    this.overlayCanvas.style.cssText =
      'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
    container.appendChild(this.overlayCanvas);
    this.overlayCtx = this.overlayCanvas.getContext('2d');
    this.resizeOverlay();

    // PBR IBL via PMREMGenerator + RoomEnvironment
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.56;

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.setSize(w, h);
    this.labelRenderer.domElement.style.position = 'absolute';
    this.labelRenderer.domElement.style.inset = '0';
    this.labelRenderer.domElement.style.pointerEvents = 'none';
    container.appendChild(this.labelRenderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.target.set(...FREE_DEFAULT.target);
    this.controls.minDistance = 5.5;
    this.controls.maxDistance = 58;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.addEventListener('start', () => {
      this.flyGoalPos = null;
      this.flyGoalTarget = null;
    });

    // Lighting: HemisphereLight + STRICTLY ONE shadow-casting DirectionalLight
    this.hemiLight = new THREE.HemisphereLight('#c7dff8', '#27303d', 0.9);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight('#fff4e0', 2.05);
    this.dirLight.position.set(18, 28, 15);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(2048, 2048);
    this.dirLight.shadow.camera.near = 4;
    this.dirLight.shadow.camera.far = 78;
    const d = 24;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.0005;
    this.dirLight.shadow.normalBias = 0.03;
    this.scene.add(this.dirLight);

    // Lightweight non-shadow indoor LED fill inside covered Warehouse #1 (for crisp CAM-02 feed!)
    this.whIndoorLight = new THREE.PointLight('#e0f2fe', 7.5, 13.5, 1.5);
    this.whIndoorLight.position.set(-11.5, 3.6, -7.2);
    this.whIndoorLight.castShadow = false;
    this.scene.add(this.whIndoorLight);

    // Outer terrain apron & grid
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(180, 180),
      new THREE.MeshStandardMaterial({ color: '#1b2432', roughness: 0.96 })
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.14;
    this.scene.add(apron);

    const grid = new THREE.GridHelper(110, 44, '#273549', '#1e293b');
    grid.position.y = -0.12;
    this.scene.add(grid);

    // Main site concrete pad
    this.siteGroundMat = new THREE.MeshStandardMaterial({
      map: createConcreteSiteTexture(),
      roughness: 0.88,
      metalness: 0.04,
    });
    const sitePad = new THREE.Mesh(new THREE.BoxGeometry(40.5, 0.24, 31.0), this.siteGroundMat);
    sitePad.position.set(-1.0, -0.12, 0.2);
    sitePad.receiveShadow = true;
    this.scene.add(sitePad);

    // Asphalt road
    this.roadMat = new THREE.MeshStandardMaterial({
      map: createAsphaltRoadTexture(),
      roughness: 0.84,
      metalness: 0.08,
    });
    const road = new THREE.Mesh(new THREE.PlaneGeometry(34, 4.7), this.roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(12.2, 0.015, -6.0);
    road.receiveShadow = true;
    this.scene.add(road);

    const apronPatch = new THREE.Mesh(new THREE.PlaneGeometry(9.5, 6.2), this.roadMat);
    apronPatch.rotation.x = -Math.PI / 2;
    apronPatch.position.set(5.2, 0.014, -5.8);
    apronPatch.receiveShadow = true;
    this.scene.add(apronPatch);

    // Contact shadows under buildings
    const contactTex = createContactShadowTexture();
    const addContact = (x: number, z: number, sx: number, sz: number) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(sx, sz),
        new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, depthWrite: false })
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.008, z);
      this.scene.add(m);
    };
    addContact(7.2, 7.6, 13.5, 10.5);
    addContact(-11.5, 7.6, 10.5, 6.2);
    addContact(-11.5, -7.5, 12.2, 8.8);
    addContact(1.5, -11.2, 10.2, 5.6);

    // Structures & interior rooms
    this.craneRig = buildTowerCrane();
    this.scene.add(this.craneRig.root);

    this.kamazRig = buildKamazTruck();
    this.kamazRig.root.position.set(14.0, 0, -6.0);
    this.kamazRig.root.rotation.y = -Math.PI / 2;
    this.scene.add(this.kamazRig.root);

    this.wh1Rig = buildWarehousePallets();
    this.scene.add(this.wh1Rig.group);

    this.wh2Rig = buildWarehouseRebar();
    this.scene.add(this.wh2Rig.group);

    const bld = buildConstructionBuilding();
    this.cam3LedMat = bld.cam3LedMat;
    this.scene.add(bld.group);

    this.bytRig = buildBytovkaAndSmokeZone();
    this.scene.add(this.bytRig.group);

    this.kppRig = buildKppGate();
    this.scene.add(this.kppRig.group);

    const floods = buildFloodlightMasts();
    this.floodRig = floods.rig;
    this.scene.add(floods.group);

    this.scene.add(buildPerimeterAndProps());
    this.scene.add(this.customGroup);

    // Zone badges
    const addZoneTag = (text: string, x: number, y: number, z: number) => {
      const el = document.createElement('div');
      el.className = 'zone-tag';
      el.textContent = text;
      const obj = new CSS2DObject(el);
      obj.position.set(x, y, z);
      this.scene.add(obj);
      this.zoneLabels.push(obj);
    };
    addZoneTag('СКЛАД №1 • CAM-02 (клик: ворота)', -11.5, 4.55, -4.1);
    addZoneTag('СКЛАД №2 • АРМАТУРА', 1.5, 2.05, -13.4);
    addZoneTag('КПП • CAM-01 (клик: шлагбаум)', 10.6, 3.3, -8.8);
    addZoneTag('КЛАДКА • CAM-03', 7.2, 3.8, 11.2);
    addZoneTag('ПРОРАБСКАЯ / КУРИЛКА • CAM-04', -9.8, 3.35, 11.4);

    // Rain particle streaks
    const dropCount = 560;
    this.rainPositions = new Float32Array(dropCount * 6);
    for (let i = 0; i < dropCount; i++) {
      const rx = (Math.random() - 0.5) * 48;
      const ry = Math.random() * 24;
      const rz = (Math.random() - 0.5) * 38;
      this.rainPositions[i * 6 + 0] = rx;
      this.rainPositions[i * 6 + 1] = ry;
      this.rainPositions[i * 6 + 2] = rz;
      this.rainPositions[i * 6 + 3] = rx - 0.16;
      this.rainPositions[i * 6 + 4] = ry - 0.95;
      this.rainPositions[i * 6 + 5] = rz + 0.08;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({ color: '#93c5fd', transparent: true, opacity: 0.0, depthWrite: false });
    this.rainLines = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rainLines.visible = false;
    this.scene.add(this.rainLines);

    // Heatmap overlay
    this.heatmapGroup = new THREE.Group();
    this.heatmapGroup.visible = false;
    const makeHeatSpot = (x: number, z: number, size: number, color: string) => {
      const mat = new THREE.MeshBasicMaterial({
        map: createRadialGlowTexture(color, 'rgba(0,0,0,0)'),
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, 0.16, z);
      this.heatmapGroup.add(mesh);
      return { mesh, mat };
    };
    this.heatSpots = {
      site_work: makeHeatSpot(5.8, 5.2, 12.5, 'rgba(16, 185, 129, 0.85)'),
      warehouse_1: makeHeatSpot(-11.5, -7.2, 10.6, 'rgba(56, 189, 248, 0.78)'),
      gate_kpp: makeHeatSpot(12.2, -5.8, 10.6, 'rgba(245, 158, 11, 0.85)'),
      smoke_zone: makeHeatSpot(-8.5, 11.8, 9.2, 'rgba(239, 68, 68, 0.92)'),
    };
    this.scene.add(this.heatmapGroup);

    // Tactical link lines
    this.scoldLineMat = new THREE.LineDashedMaterial({ color: '#34d399', dashSize: 0.55, gapSize: 0.3, transparent: true, opacity: 0.9 });
    this.scoldLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 2, 1), new THREE.Vector3(2, 1, 2)]),
      this.scoldLineMat
    );
    this.scoldLine.visible = false;
    this.scene.add(this.scoldLine);

    this.dominoLineMat = new THREE.LineDashedMaterial({ color: '#ef4444', dashSize: 0.7, gapSize: 0.35, transparent: true, opacity: 0.88 });
    this.dominoLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(7.2, 1.9, -2.1),
        new THREE.Vector3(-2.0, 2.2, 0.0),
        new THREE.Vector3(14.0, 2.2, -6.0),
        new THREE.Vector3(6.2, 2.0, 4.2),
      ]),
      this.dominoLineMat
    );
    this.dominoLine.computeLineDistances();
    this.scene.add(this.dominoLine);

    // RTS click-to-move destination marker
    this.moveMarkerMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.moveMarker = new THREE.Mesh(new THREE.RingGeometry(0.25, 0.52, 24), this.moveMarkerMat);
    this.moveMarker.rotation.x = -Math.PI / 2;
    this.moveMarker.position.y = 0.17;
    this.moveMarker.visible = false;
    this.scene.add(this.moveMarker);

    // Pointer listeners (workers, clickable gates/doors, RTS floor click, fixed-cam PTZ drag)
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointermove', this.handlePointerMove);
    dom.addEventListener('pointerup', this.handlePointerUp);

    this.applyRoofVisibility(this.cameraMode);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.animate();
  }

  private makeFixedCam(id: CameraId, aspect: number): THREE.PerspectiveCamera {
    const cfg = FIXED_CAM_CONFIGS[id];
    const cam = new THREE.PerspectiveCamera(cfg.fov, aspect, 0.2, 140);
    cam.position.set(...cfg.pos);
    cam.lookAt(...cfg.target);
    return cam;
  }

  private applyRoofVisibility(viewMode: CameraMode): void {
    if (this.roofMode === 'closed') {
      this.wh1Rig.roofGroup.visible = true;
      this.bytRig.roofGroup.visible = true;
      this.kppRig.roofMesh.visible = true;
    } else if (this.roofMode === 'open') {
      this.wh1Rig.roofGroup.visible = false;
      this.bytRig.roofGroup.visible = false;
      this.kppRig.roofMesh.visible = false;
    } else {
      // 'auto': realistic indoor ceiling when looking from CAM-02 inside warehouse; cutaway outside!
      this.wh1Rig.roofGroup.visible = viewMode === 'cam2';
      this.bytRig.roofGroup.visible = viewMode === 'cam1' || viewMode === 'cam2';
      this.kppRig.roofMesh.visible = viewMode !== 'free';
    }
  }

  private updatePointerNdc(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private handlePointerDown = (e: PointerEvent) => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    if (this.cameraMode !== 'free' && e.button === 0) {
      this.ptzDragging = true;
    }
  };

  private handlePointerMove = (e: PointerEvent) => {
    // Fixed CCTV subtle PTZ pan/tilt drag (±24 deg yaw, ±12 deg pitch)
    if (this.ptzDragging && this.cameraMode !== 'free') {
      const dx = e.movementX || 0;
      const dy = e.movementY || 0;
      this.ptzYaw = Math.max(-0.42, Math.min(0.42, this.ptzYaw - dx * 0.0032));
      this.ptzPitch = Math.max(-0.22, Math.min(0.22, this.ptzPitch - dy * 0.0025));
      return;
    }

    // Hover cursor feedback over workers & interactive gates
    this.updatePointerNdc(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const interactables: THREE.Object3D[] = [
      this.kppRig.barrierHitMesh,
      this.wh1Rig.doorHitMesh,
      ...Array.from(this.workers.values()).map((w) => w.hitMesh),
    ];
    const hits = this.raycaster.intersectObjects(interactables, false);
    if (hits.length > 0) {
      this.renderer.domElement.style.cursor = 'pointer';
    } else if (this.manualActive) {
      this.renderer.domElement.style.cursor = 'crosshair';
    } else if (this.cameraMode !== 'free') {
      this.renderer.domElement.style.cursor = 'grab';
    } else {
      this.renderer.domElement.style.cursor = 'default';
    }
  };

  private handlePointerUp = (e: PointerEvent) => {
    this.ptzDragging = false;
    const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    if (moved > 6) return;

    this.updatePointerNdc(e);
    this.raycaster.setFromCamera(this.pointer, this.camera);

    // 1) Workers
    const workerHits = this.raycaster.intersectObjects(
      Array.from(this.workers.values()).map((w) => w.hitMesh),
      false
    );
    if (workerHits.length > 0) {
      const wid = workerHits[0].object.userData.workerId as string | undefined;
      if (wid) {
        this.callbacks.onSelectWorker(wid);
        return;
      }
    }

    // 2) Interactive clickable 3D objects (KPP barrier & Warehouse #1 roll-up door!)
    const objHits = this.raycaster.intersectObjects(
      [this.kppRig.barrierHitMesh, this.wh1Rig.doorHitMesh],
      false
    );
    if (objHits.length > 0) {
      const id = objHits[0].object.userData.interactive as InteractiveObjectId | undefined;
      if (id) {
        this.callbacks.onToggleObject(id);
        return;
      }
    }

    // 3) Ground click-to-move when a worker is in Manual Control mode
    if (this.manualActive && this.selectedWorkerId) {
      const pt = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.groundPlane, pt)) {
        if (pt.x >= -19 && pt.x <= 19.5 && pt.z >= -14 && pt.z <= 14.5) {
          this.spawnMoveMarker(pt.x, pt.z);
          this.callbacks.onGroundClick(Number(pt.x.toFixed(2)), Number(pt.z.toFixed(2)));
        }
      }
    }
  };

  private spawnMoveMarker(x: number, z: number): void {
    this.moveMarker.position.set(x, 0.17, z);
    this.moveMarker.visible = true;
    this.moveMarkerLife = 1.0;
  }

  private handleResize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    this.resizeOverlay();
  }

  // --- Public Controls ---

  /** Capture JPEG either from current viewport or directly from a specific IP camera (cam1..cam4)! */
  public captureFrame(camId?: CameraId): Promise<string> {
    return new Promise((resolve) => {
      this.captureQueue.push({ camId, resolve });
    });
  }

  /** Register/clear the 4 2D canvases of the 2x2 NVR Quad-View monitor. */
  public setQuadTargets(targets: Partial<Record<CameraId, HTMLCanvasElement | null>> | null): void {
    this.quadTargets = targets;
    this.quadLastRender = 0;
  }

  public setRoofMode(mode: RoofMode): void {
    this.roofMode = mode;
    this.applyRoofVisibility(this.cameraMode);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.ptzYaw = 0;
    this.ptzPitch = 0;

    if (mode === 'free') {
      this.controls.enabled = true;
      this.camera.fov = FREE_DEFAULT.fov;
      this.camera.updateProjectionMatrix();
      this.flyGoalPos = new THREE.Vector3(...FREE_DEFAULT.pos);
      this.flyGoalTarget = new THREE.Vector3(...FREE_DEFAULT.target);
    } else {
      this.controls.enabled = false;
      this.flyGoalPos = null;
      this.flyGoalTarget = null;
      const cfg = FIXED_CAM_CONFIGS[mode];
      this.camera.fov = cfg.fov;
      this.camera.updateProjectionMatrix();
      this.camera.position.set(...cfg.pos);
      this.camera.lookAt(...cfg.target);
    }
    this.applyRoofVisibility(mode);
  }

  public resetPtz(): void {
    this.ptzYaw = 0;
    this.ptzPitch = 0;
  }

  public flyTo(x: number, z: number, distance = 11): void {
    if (this.cameraMode !== 'free') {
      this.cameraMode = 'free';
      this.controls.enabled = true;
      this.camera.fov = FREE_DEFAULT.fov;
      this.camera.updateProjectionMatrix();
      this.applyRoofVisibility('free');
    }
    this.flyGoalTarget = new THREE.Vector3(x, 1.2, z);
    this.flyGoalPos = new THREE.Vector3(x + distance * 0.72, distance * 0.78, z + distance * 0.82);
  }

  public setShowHeatmap(show: boolean): void {
    this.showHeatmap = show;
    this.heatmapGroup.visible = show;
  }

  public setShowThoughts(show: boolean): void {
    this.showThoughts = show;
    if (this.currentSnapshot) {
      for (const w of this.currentSnapshot.workers) {
        this.workers.get(w.id)?.syncState(w, this.showThoughts, this.selectedWorkerId === w.id);
      }
    }
  }

  public setSelectedWorker(id: string | null, isManual = false): void {
    this.selectedWorkerId = id;
    this.manualActive = Boolean(id && isManual);
    if (this.currentSnapshot) {
      for (const w of this.currentSnapshot.workers) {
        this.workers.get(w.id)?.syncState(w, this.showThoughts, id === w.id);
      }
    }
  }

  /** Sync 3D twin from live WebSocket WorldSnapshot (or Replay frame). */
  public applySnapshot(snap: WorldSnapshot): void {
    this.currentSnapshot = snap;
    this.targetNight = snap.is_night ? 1 : 0;
    this.targetRain = snap.weather === 'rain' ? 1 : 0;
    this.dominoActive = snap.domino_active;

    // Warehouses & doors
    this.wh1Rig.updateCount(snap.inventory.pallets.actual, snap.inventory.pallets.invoice);
    this.wh2Rig.updateCount(snap.inventory.rebar_bundles.actual);

    const whOpen = snap.doors?.warehouse_door_open ?? true;
    const kppLocked = snap.doors?.kpp_locked ?? false;
    this.targetShutterScale = whOpen ? 0.08 : 1.0;
    const whColor = whOpen ? '#10b981' : '#ef4444';
    this.wh1Rig.doorLedMat.color.set(whColor);
    this.wh1Rig.doorLedMat.emissive.set(whColor);

    const kppColor = kppLocked ? '#ef4444' : snap.truck.barrier_open ? '#10b981' : '#f59e0b';
    this.kppRig.barrierLedMat.color.set(kppColor);
    this.kppRig.barrierLedMat.emissive.set(kppColor);

    // Crane
    this.targetCraneAngle = snap.crane.angle_rad;
    this.targetTrolleyPos = snap.crane.trolley_pos;
    this.targetHookDepth = snap.crane.hook_depth ?? 0.35;

    // KamAZ Truck & KPP barrier
    this.targetTruckX = snap.truck.x;
    this.targetBarrierAngle = !kppLocked && snap.truck.barrier_open ? -1.32 : 0.0;
    this.kamazRig.cargoMeshes.forEach((m, i) => {
      m.visible = i < snap.truck.cargo_pallets;
    });

    // Workers
    const selW = snap.workers.find((x) => x.id === this.selectedWorkerId);
    this.manualActive = Boolean(selW?.manual_control);
    for (const w of snap.workers) {
      let rig = this.workers.get(w.id);
      if (!rig) {
        rig = new WorkerRig(w, this.callbacks.onSelectWorker);
        this.workers.set(w.id, rig);
        this.scene.add(rig.root);
      }
      rig.setVisible(true);
      rig.syncState(w, this.showThoughts, this.selectedWorkerId === w.id);
    }

    // Heatmap
    this.heatSpots.site_work.mat.opacity = 0.15 + snap.heatmap.site_work * 0.65;
    this.heatSpots.warehouse_1.mat.opacity = 0.15 + snap.heatmap.warehouse_1 * 0.62;
    this.heatSpots.gate_kpp.mat.opacity = 0.15 + snap.heatmap.gate_kpp * 0.7;
    this.heatSpots.smoke_zone.mat.opacity = 0.18 + snap.heatmap.smoke_zone * 0.8;

    this.syncBeacons(snap.alerts);
    this.syncCustomObjects(snap.custom_objects ?? []);
  }

  /** Render user-verified extra objects & zones from the AI Room Scanner inside 3D! */
  private syncCustomObjects(objs: CustomTwinObject[]): void {
    const sig = objs.map((o) => `${o.id}:${o.label}:${o.role}:${o.world_x}:${o.world_z}`).join('|');
    if (sig === this.customSig) return;
    this.customSig = sig;

    this.customLabels.forEach((l) => l.element.remove());
    this.customLabels = [];
    while (this.customGroup.children.length > 0) {
      this.customGroup.remove(this.customGroup.children[0]);
    }

    for (const o of objs) {
      const meta = SCAN_ROLE_META[o.role as ScanRoleType] ?? SCAN_ROLE_META.tools;
      const col = meta.color;
      const g = new THREE.Group();
      g.position.set(o.world_x, 0, o.world_z);

      if (o.role === 'tools') {
        const crate = new THREE.Mesh(
          new THREE.BoxGeometry(0.95, 0.62, 0.68),
          new THREE.MeshStandardMaterial({ color: col, roughness: 0.45, metalness: 0.3 })
        );
        crate.position.y = 0.36;
        crate.castShadow = true;
        const lid = new THREE.Mesh(
          new THREE.BoxGeometry(1.0, 0.12, 0.72),
          new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.5, metalness: 0.6 })
        );
        lid.position.y = 0.7;
        g.add(crate, lid);
      } else {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.05, 1.32, 24),
          new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.09;
        g.add(ring);
      }

      const el = document.createElement('div');
      el.className = 'zone-tag';
      el.style.borderColor = col;
      el.style.color = '#f8fafc';
      el.textContent = `📷 ${o.label}`;
      const lbl = new CSS2DObject(el);
      lbl.position.set(0, o.role === 'tools' ? 1.25 : 0.7, 0);
      g.add(lbl);
      this.customLabels.push(lbl);
      this.customGroup.add(g);
    }
  }

  /** Sync 3D twin directly from CV video frame (master clock = video.currentTime). */
  public applyCvFrame(frame: CvFrame, invoicePallets: number): void {
    this.targetNight = 0;
    this.targetRain = 0;
    this.dominoActive = false;
    this.targetShutterScale = 0.08;

    this.wh1Rig.updateCount(frame.pallets, invoicePallets);
    this.wh2Rig.updateCount(frame.rebar);
    this.targetBarrierAngle = frame.late_recorded ? -1.0 : 0.0;

    for (const [id, rig] of this.workers.entries()) {
      if (id === 'bakyt') {
        rig.setVisible(frame.person_present);
        if (frame.person_present) {
          rig.syncState(
            {
              id: 'bakyt', name: 'CV: Рабочий', role: 'Объект YOLO',
              x: frame.worker_x, z: frame.worker_z, rot_y: 0,
              moving: true, carrying_pallet: frame.carrying, manual_control: false,
              target_zone: frame.theft_alarm ? 'gate_outside' : 'site_work',
              action: frame.theft_alarm ? 'STEAL_PALLET' : frame.phone ? 'USE_PHONE' : 'WORK_SITE',
              target_worker_id: null, helmet: frame.helmet,
              energy: 65, discipline: 40, stress: frame.theft_alarm ? 90 : 30,
              late_min: frame.late_recorded ? 18 : 0, schedule: '08:00–17:00',
              thought: frame.theft_alarm
                ? 'ТРЕВОГА: вынос за КПП!'
                : !frame.helmet && frame.phone
                ? 'Кепка снята + телефон!'
                : !frame.helmet
                ? 'HSV: кепка снята!'
                : frame.carrying
                ? 'Несу паллету (book)'
                : 'Обнаружен YOLO11m + Pose',
              memory: [],
            },
            true,
            false
          );
        }
      } else {
        rig.setVisible(false);
      }
    }

    const cvAlerts: AlertItem[] = [];
    if (!frame.helmet) {
      cvAlerts.push({
        id: 'CV-HELMET', time: `${frame.t.toFixed(1)}s`, severity: 'high',
        category: 'helmet', camera_id: 'cam3', zone: 'site_work',
        x: frame.worker_x, z: frame.worker_z,
        title: 'CV: Без каски', ai_summary: 'Снята кепка', resolved: false, telegram_sent: false,
      });
    }
    if (frame.theft_alarm) {
      cvAlerts.push({
        id: 'CV-THEFT', time: `${frame.t.toFixed(1)}s`, severity: 'critical',
        category: 'theft', camera_id: 'cam1', zone: 'gate_kpp',
        x: 16.5, z: -2.6,
        title: 'CV: Хищение за КПП', ai_summary: 'Вынос book за дверь', resolved: false, telegram_sent: false,
      });
    }
    this.syncBeacons(cvAlerts);
  }

  private syncBeacons(alerts: AlertItem[]): void {
    const now = performance.now();
    const activeIds = new Set<string>();

    for (const a of alerts) {
      if (a.severity === 'low') continue;
      if (!a.resolved) {
        activeIds.add(a.id);
        let entry = this.beacons.get(a.id);
        const hex = a.severity === 'critical' ? '#ef4444' : a.severity === 'high' ? '#f43f5e' : '#f59e0b';
        if (!entry) {
          entry = this.createBeacon(a.id, a.x, a.z, hex);
          this.beacons.set(a.id, entry);
          this.scene.add(entry.group);
        }
        entry.group.position.set(a.x, 0, a.z);
        entry.resolvedAt = null;
        entry.pillarMat.color.set(hex);
        entry.ringMat.color.set(hex);
      } else {
        const entry = this.beacons.get(a.id);
        if (entry) {
          activeIds.add(a.id);
          if (entry.resolvedAt === null) {
            entry.resolvedAt = now;
            entry.pillarMat.color.set('#10b981');
            entry.ringMat.color.set('#10b981');
          }
        }
      }
    }

    for (const [id, entry] of this.beacons.entries()) {
      if (!activeIds.has(id) || (entry.resolvedAt !== null && now - entry.resolvedAt > 5500)) {
        this.scene.remove(entry.group);
        entry.pillarMat.dispose();
        entry.ringMat.dispose();
        this.beacons.delete(id);
      }
    }
  }

  private createBeacon(id: string, x: number, z: number, hex: string): BeaconEntry {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    const pillarMat = new THREE.MeshBasicMaterial({
      color: hex, transparent: true, opacity: 0.32,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.38, 3.8, 12, 1, true), pillarMat);
    pillar.position.y = 1.9;
    group.add(pillar);

    const ringMat = new THREE.MeshBasicMaterial({
      color: hex, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.85, 24), ringMat);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.y = 0.16;
    group.add(ringMesh);
    return { id, group, pillarMat, ringMesh, ringMat, resolvedAt: null };
  }

  /** Round-robin render 1 CCTV thumbnail into its 2D canvas without creating extra WebGL contexts! */
  private renderOneQuadThumb(now: number): void {
    if (!this.quadTargets || now - this.quadLastRender < 120) return;
    this.quadLastRender = now;

    const camId = CAM_ORDER[this.quadNextIdx % CAM_ORDER.length];
    this.quadNextIdx++;
    const dest = this.quadTargets[camId];
    if (!dest) return;
    const ctx = dest.getContext('2d');
    if (!ctx) return;

    const cssW = Math.max(1, this.container.clientWidth);
    const cssH = Math.max(1, this.container.clientHeight);
    const pr = this.renderer.getPixelRatio();
    const tw = Math.min(320, Math.floor(cssW * 0.5));
    const th = Math.min(200, Math.floor(tw * (dest.height / Math.max(1, dest.width))));
    if (tw < 40 || th < 30) return;

    const cam = this.fixedCams[camId];
    cam.aspect = tw / th;
    cam.updateProjectionMatrix();

    // Render with authentic roof visibility for that specific camera (e.g. ceiling ON inside CAM-02!)
    this.applyRoofVisibility(camId);
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(0, 0, tw, th);
    this.renderer.setScissor(0, 0, tw, th);
    this.renderer.render(this.scene, cam);
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, cssW, cssH);

    // Blit WebGL bottom-left corner straight into destination 2D canvas
    const srcW = Math.floor(tw * pr);
    const srcH = Math.floor(th * pr);
    const srcY = this.renderer.domElement.height - srcH;
    ctx.drawImage(this.renderer.domElement, 0, srcY, srcW, srcH, 0, 0, dest.width, dest.height);
    if (this.detectMode !== 'off') this.drawDetections(ctx, cam, dest.width, dest.height, camId, false);

    // Restore main viewport roof visibility
    this.applyRoofVisibility(this.cameraMode);
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.elapsed += dt;

    this.fpsFrames++;
    if (this.callbacks.onFpsUpdate && now - this.fpsLastCheck >= 1000) {
      this.callbacks.onFpsUpdate(Math.round((this.fpsFrames * 1000) / (now - this.fpsLastCheck)));
      this.fpsFrames = 0;
      this.fpsLastCheck = now;
    }

    // Smooth Day / Night lighting
    this.nightFactor += (this.targetNight - this.nightFactor) * Math.min(1, dt * 3.0);
    this.curSky.copy(this.daySky).lerp(this.nightSky, this.nightFactor);
    this.fog.color.copy(this.curSky);
    this.fog.density = this.cameraMode === 'cam2' ? 0.002 : 0.0105 + this.nightFactor * 0.0055;
    this.scene.environmentIntensity = 0.56 - this.nightFactor * 0.32;
    this.hemiLight.intensity = 0.9 - this.nightFactor * 0.5;
    this.dirLight.intensity = 2.05 - this.nightFactor * 1.48;
    this.dirLight.color.copy(this.daySun).lerp(this.nightMoon, this.nightFactor);
    this.whIndoorLight.intensity = 6.5 + this.nightFactor * 9.5;
    this.wh1Rig.interiorLampMat.emissiveIntensity = 1.1 + this.nightFactor * 1.9;
    this.bytRig.interiorLampMat.emissiveIntensity = 0.6 + this.nightFactor * 1.8;

    const nf = this.nightFactor;
    this.floodRig.lampMats.forEach((m) => (m.emissiveIntensity = 0.06 + nf * 2.8));
    this.floodRig.coneMats.forEach((m) => (m.opacity = nf * 0.22));
    this.floodRig.groundPoolMats.forEach((m) => (m.opacity = nf * 0.42));
    this.bytRig.windowMat.emissiveIntensity = 0.1 + nf * 1.6;
    this.kppRig.windowMat.emissiveIntensity = 0.14 + nf * 1.7;
    this.kamazRig.headlightMat.emissiveIntensity = 0.25 + nf * 2.6;
    if (this.kamazRig.headlightCones[0]) {
      (this.kamazRig.headlightCones[0].material as THREE.MeshBasicMaterial).opacity = nf * 0.24;
    }

    // Rain particle streaks + wet asphalt roughness
    this.rainFactor += (this.targetRain - this.rainFactor) * Math.min(1, dt * 2.5);
    this.roadMat.roughness = 0.84 - this.rainFactor * 0.58;
    this.siteGroundMat.roughness = 0.88 - this.rainFactor * 0.42;
    this.rainLines.visible = this.rainFactor > 0.02 && this.cameraMode !== 'cam2';
    if (this.rainLines.visible) {
      this.rainMat.opacity = this.rainFactor * 0.48;
      const arr = this.rainPositions;
      const fallY = dt * 22;
      const driftX = -dt * 3.6;
      for (let i = 0; i < arr.length; i += 6) {
        arr[i] += driftX;
        arr[i + 1] -= fallY;
        arr[i + 3] += driftX;
        arr[i + 4] -= fallY;
        if (arr[i + 4] < 0) {
          const rx = (Math.random() - 0.5) * 48;
          const ry = 20 + Math.random() * 6;
          const rz = (Math.random() - 0.5) * 38;
          arr[i] = rx; arr[i + 1] = ry; arr[i + 2] = rz;
          arr[i + 3] = rx - 0.16; arr[i + 4] = ry - 0.95; arr[i + 5] = rz + 0.08;
        }
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;
    }

    // Crane motion & blinking REC LEDs on all 4 IP cameras
    this.craneRig.slewingGroup.rotation.y += (this.targetCraneAngle - this.craneRig.slewingGroup.rotation.y) * Math.min(1, dt * 3.5);
    this.craneRig.trolleyGroup.position.x += (2.8 + this.targetTrolleyPos * 9.8 - this.craneRig.trolleyGroup.position.x) * Math.min(1, dt * 3.5);
    const cableLen = 2.8 + this.targetHookDepth * 7.2;
    this.craneRig.cableMesh.scale.y = cableLen;
    this.craneRig.cableMesh.position.y = -cableLen * 0.5;
    this.craneRig.hookGroup.position.y = -cableLen;

    (this.craneRig.hazardRing.material as THREE.MeshBasicMaterial).opacity = 0.16 + 0.14 * Math.sin(this.elapsed * 3.2);
    const blink = Math.sin(this.elapsed * 4.5) > 0 ? 2.6 : 0.25;
    this.craneRig.apexBeaconMat.emissiveIntensity = blink;
    this.kppRig.camLedMat.emissiveIntensity = blink;
    this.wh1Rig.camLedMat.emissiveIntensity = blink;
    this.cam3LedMat.emissiveIntensity = blink;
    this.bytRig.cam4LedMat.emissiveIntensity = blink;

    // KamAZ wheels + KPP barrier + Warehouse #1 roll-up shutter animation
    const prevX = this.currentTruckX;
    this.currentTruckX += (this.targetTruckX - this.currentTruckX) * Math.min(1, dt * 4.5);
    this.kamazRig.root.position.x = this.currentTruckX;
    const dxTruck = this.currentTruckX - prevX;
    if (Math.abs(dxTruck) > 0.0005) {
      this.kamazRig.wheels.forEach((w) => (w.rotation.x -= dxTruck * 1.9));
    }
    this.kppRig.barrierPivot.rotation.x += (this.targetBarrierAngle - this.kppRig.barrierPivot.rotation.x) * Math.min(1, dt * 6.0);
    this.wh1Rig.shutterMesh.scale.y += (this.targetShutterScale - this.wh1Rig.shutterMesh.scale.y) * Math.min(1, dt * 5.5);

    // Workers
    for (const [id, rig] of this.workers.entries()) {
      rig.update(dt, this.elapsed, id === this.selectedWorkerId);
    }

    // RTS move marker pulse fade
    if (this.moveMarkerLife > 0) {
      this.moveMarkerLife = Math.max(0, this.moveMarkerLife - dt * 1.35);
      this.moveMarker.scale.setScalar(1.5 - this.moveMarkerLife * 0.65);
      this.moveMarkerMat.opacity = this.moveMarkerLife * 0.85;
      if (this.moveMarkerLife <= 0) this.moveMarker.visible = false;
    }

    // Tactical dashed links
    const snap = this.currentSnapshot;
    const azState = snap?.workers.find((w) => w.id === 'azamat');
    if (snap && snap.mode === 'simulation' && azState?.action === 'SCOLD_WORKER' && azState.target_worker_id) {
      const azRig = this.workers.get('azamat');
      const tgRig = this.workers.get(azState.target_worker_id);
      if (azRig && tgRig) {
        const p1 = azRig.getPosition().clone().setY(1.85);
        const p2 = tgRig.getPosition().clone().setY(1.85);
        const mid = p1.clone().add(p2).multiplyScalar(0.5);
        mid.y = 3.1 + Math.sin(this.elapsed * 5) * 0.25;
        this.scoldLine.geometry.setFromPoints(new THREE.QuadraticBezierCurve3(p1, mid, p2).getPoints(16));
        this.scoldLine.computeLineDistances();
        this.scoldLine.visible = true;
      }
    } else {
      this.scoldLine.visible = false;
    }

    if (this.dominoActive && (!snap || snap.mode === 'simulation')) {
      const erlanRig = this.workers.get('erlan');
      const ep = erlanRig ? erlanRig.getPosition() : new THREE.Vector3(7.2, 0, -2.1);
      this.dominoLine.geometry.setFromPoints([
        new THREE.Vector3(ep.x, 1.95, ep.z),
        new THREE.Vector3(-2.0, 2.6, 0.0),
        new THREE.Vector3(this.currentTruckX, 2.8, -6.0),
        new THREE.Vector3(6.2, 2.2, 4.4),
      ]);
      this.dominoLine.computeLineDistances();
      this.dominoLine.visible = true;
      this.dominoLineMat.opacity = 0.52 + 0.36 * Math.sin(this.elapsed * 5.0);
    } else {
      this.dominoLine.visible = false;
    }

    // Beacons
    for (const entry of this.beacons.values()) {
      const s = 0.85 + ((this.elapsed * 1.4) % 1) * 1.3;
      entry.ringMesh.scale.setScalar(s);
      if (entry.resolvedAt !== null) {
        entry.pillarMat.opacity = 0.44;
        entry.ringMat.opacity = 0.65;
      } else {
        entry.pillarMat.opacity = 0.24 + 0.16 * Math.sin(this.elapsed * 5.5);
        entry.ringMat.opacity = Math.max(0.08, 0.85 - ((this.elapsed * 1.4) % 1) * 0.78);
      }
    }

    // Update round-robin 2x2 NVR thumbnails before main render
    this.renderOneQuadThumb(now);

    // Handle on-demand Telegram alert JPEG captures (can capture directly from nearest CCTV cam!)
    if (this.captureQueue.length > 0) {
      const batch = this.captureQueue.splice(0, this.captureQueue.length);
      for (const req of batch) {
        if (req.camId && this.fixedCams[req.camId]) {
          const cam = this.fixedCams[req.camId];
          cam.aspect = this.camera.aspect;
          cam.updateProjectionMatrix();
          this.applyRoofVisibility(req.camId);
          const prevFog = this.fog.density;
          if (req.camId === 'cam2') this.fog.density = 0.002;
          this.renderer.render(this.scene, cam);
          req.resolve(this.composeCapture(cam, req.camId));
          this.fog.density = prevFog;
          this.applyRoofVisibility(this.cameraMode);
        } else {
          this.renderer.render(this.scene, this.camera);
          req.resolve(this.composeCapture(this.camera, this.cameraMode));
        }
      }
    }

    // Camera positioning: Free Orbit vs Fixed IP Camera (with smooth PTZ drag)
    if (this.cameraMode === 'free') {
      if (this.flyGoalPos && this.flyGoalTarget) {
        const fk = Math.min(1, dt * 4.8);
        this.camera.position.lerp(this.flyGoalPos, fk);
        this.controls.target.lerp(this.flyGoalTarget, fk);
        if (
          this.camera.position.distanceTo(this.flyGoalPos) < 0.18 &&
          this.controls.target.distanceTo(this.flyGoalTarget) < 0.15
        ) {
          this.flyGoalPos = null;
          this.flyGoalTarget = null;
        }
      }
      this.controls.update();
    } else {
      const cfg = FIXED_CAM_CONFIGS[this.cameraMode];
      const origin = new THREE.Vector3(...cfg.pos);
      const baseDir = new THREE.Vector3(...cfg.target).sub(origin);
      const spherical = new THREE.Spherical().setFromVector3(baseDir);
      spherical.theta += this.ptzYaw;
      spherical.phi = Math.max(0.25, Math.min(Math.PI - 0.18, spherical.phi + this.ptzPitch));
      const lookTarget = origin.clone().add(new THREE.Vector3().setFromSpherical(spherical));
      this.camera.position.copy(origin);
      this.camera.lookAt(lookTarget);
    }

    this.renderer.render(this.scene, this.camera);
    this.drawMainOverlay();
    this.labelRenderer.render(this.scene, this.camera);
  };

  // ===================== AI detection rectangles (CCTV / YOLO style) =====================

  public setDetectionMode(mode: DetectionMode): void {
    this.detectMode = mode;
  }

  private resizeOverlay(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.overlayDpr = dpr;
    this.overlayCanvas.width = Math.round(Math.max(1, this.container.clientWidth) * dpr);
    this.overlayCanvas.height = Math.round(Math.max(1, this.container.clientHeight) * dpr);
  }

  private detConf(id: string): number {
    let h = 0;
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 997;
    return 0.86 + 0.1 * Math.abs(Math.sin(h * 1.7 + this.elapsed * 0.6));
  }

  private static boxCorners(
    cx: number,
    y0: number,
    y1: number,
    cz: number,
    hx: number,
    hz: number
  ): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    for (const sx of [-1, 1]) {
      for (const sy of [y0, y1]) {
        for (const sz of [-1, 1]) out.push(new THREE.Vector3(cx + sx * hx, sy, cz + sz * hz));
      }
    }
    return out;
  }

  /** Everything an AI guard would outline: people, truck, pallets, rebar and scanned objects. */
  private collectDetections(viewMode: CameraMode): DetectionItem[] {
    const snap = this.currentSnapshot;
    const items: DetectionItem[] = [];
    if (!snap) return items;

    const inWh = (x: number, z: number) => x >= -16.5 && x <= -6.4 && z >= -10.9 && z <= -4.1;
    const inByt = (x: number, z: number) => x >= -15.2 && x <= -7.8 && z >= 5.8 && z <= 9.4;
    // simple occlusion rule: interiors are visible only from the camera that is inside / has a window
    const visible = (x: number, z: number): boolean => {
      if (viewMode === 'free') return true;
      const w = inWh(x, z);
      if (viewMode === 'cam2') return w;
      if (w) return false;
      if (inByt(x, z)) return viewMode === 'cam4';
      return true;
    };

    for (const [id, rig] of this.workers) {
      if (!rig.root.visible) continue;
      const p = rig.getPosition();
      if (!visible(p.x, p.z)) continue;
      const st = rig.getState();
      const bad = !st.helmet || st.action === 'STEAL_PALLET';
      const pct = Math.round(this.detConf(id) * 100);
      const flag =
        st.action === 'STEAL_PALLET'
          ? ' • ХИЩЕНИЕ'
          : !st.helmet
          ? ' • БЕЗ КАСКИ'
          : st.carrying_pallet
          ? ' • несет паллету'
          : st.action === 'USE_PHONE'
          ? ' • телефон'
          : ' • каска OK';
      items.push({
        corners: SiteScene.boxCorners(p.x, 0, 2.05, p.z, 0.42, 0.34),
        label: `${st.name} person ${pct}%${flag}`,
        color: bad ? '#ef4444' : '#22c55e',
        kind: 'person',
      });
    }

    const tr = this.kamazRig.root;
    if (tr.position.x < 24 && visible(tr.position.x, tr.position.z)) {
      tr.updateMatrixWorld();
      const corners: THREE.Vector3[] = [];
      for (const sx of [-1.25, 1.25]) {
        for (const sy of [0.2, 3.1]) {
          for (const sz of [-3.2, 3.3]) corners.push(new THREE.Vector3(sx, sy, sz).applyMatrix4(tr.matrixWorld));
        }
      }
      const blocked = snap.truck.state === 'blocked_gate';
      items.push({
        corners,
        label: `truck КамАЗ ${Math.round(this.detConf('truck') * 100)}%${blocked ? ' • затор' : ''}`,
        color: blocked ? '#f97316' : '#f59e0b',
        kind: 'object',
      });
    }

    const m = new THREE.Matrix4();
    const pv = new THREE.Vector3();
    const ps = new THREE.Vector3();
    const pq = new THREE.Quaternion();
    const gp = this.wh1Rig.group.position;
    for (let i = 0; i < this.wh1Rig.blockInst.count; i++) {
      this.wh1Rig.blockInst.getMatrixAt(i, m);
      m.decompose(pv, pq, ps);
      if (ps.x < 0.2) continue;
      const wx = gp.x + pv.x;
      const wz = gp.z + pv.z;
      if (!visible(wx, wz)) continue;
      items.push({
        corners: SiteScene.boxCorners(wx, pv.y - 0.37, pv.y + 0.37, wz, 0.56, 0.46),
        label: `pallet ${Math.round(this.detConf('p' + i) * 100)}%`,
        color: '#10b981',
        kind: 'object',
        minLabelW: 58,
      });
    }

    const rebarN = snap.inventory.rebar_bundles.actual;
    if (rebarN > 0 && visible(1.5, -11.2)) {
      items.push({
        corners: SiteScene.boxCorners(1.5, 0.45, 1.55, -11.2, 3.15, 1.05),
        label: `rebar ×${rebarN} ${Math.round(this.detConf('rebar') * 100)}%`,
        color: '#38bdf8',
        kind: 'object',
      });
    }

    for (const o of snap.custom_objects ?? []) {
      if (!visible(o.world_x, o.world_z)) continue;
      const col = SCAN_ROLE_META[o.role as ScanRoleType]?.color ?? '#f59e0b';
      if (o.role === 'tools') {
        items.push({
          corners: SiteScene.boxCorners(o.world_x, 0.05, 0.8, o.world_z, 0.55, 0.4),
          label: `${o.label} ${Math.round(this.detConf(o.id) * 100)}%`,
          color: col,
          kind: 'object',
        });
      } else {
        items.push({
          corners: SiteScene.boxCorners(o.world_x, 0, 0.06, o.world_z, 1.3, 1.3),
          label: `зона: ${o.label}`,
          color: col,
          kind: 'object',
          dashed: true,
        });
      }
    }
    return items;
  }

  private projectCorners(
    corners: THREE.Vector3[],
    cam: THREE.PerspectiveCamera,
    W: number,
    H: number
  ): { x: number; y: number; w: number; h: number } | null {
    const cs = new THREE.Vector3();
    const nd = new THREE.Vector3();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of corners) {
      cs.copy(c).applyMatrix4(cam.matrixWorldInverse);
      if (cs.z > -0.15) return null; // behind the camera
      nd.copy(c).project(cam);
      const sx = (nd.x * 0.5 + 0.5) * W;
      const sy = (-nd.y * 0.5 + 0.5) * H;
      if (sx < minX) minX = sx;
      if (sx > maxX) maxX = sx;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
    }
    if (maxX < 0 || minX > W || maxY < 0 || minY > H) return null;
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  private drawDetections(
    ctx: CanvasRenderingContext2D,
    cam: THREE.PerspectiveCamera,
    W: number,
    H: number,
    viewMode: CameraMode,
    hud: boolean
  ): void {
    const items = this.collectDetections(viewMode);
    const k = Math.max(0.62, Math.min(2.2, W / 900));
    let persons = 0;
    let objects = 0;

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.textBaseline = 'top';
    for (const it of items) {
      const r = this.projectCorners(it.corners, cam, W, H);
      if (!r || r.w < 4 || r.h < 4) continue;
      if (it.kind === 'person') persons++;
      else objects++;

      ctx.strokeStyle = it.color;
      ctx.fillStyle = `${it.color}1a`;
      ctx.lineWidth = (it.kind === 'person' ? 2.2 : 1.5) * k;
      ctx.setLineDash(it.dashed ? [6 * k, 4 * k] : []);
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.setLineDash([]);

      // bold corner brackets (CCTV look)
      const t = Math.min(13 * k, r.w * 0.3, r.h * 0.3);
      ctx.lineWidth = 3 * k;
      ctx.beginPath();
      ctx.moveTo(r.x, r.y + t); ctx.lineTo(r.x, r.y); ctx.lineTo(r.x + t, r.y);
      ctx.moveTo(r.x + r.w - t, r.y); ctx.lineTo(r.x + r.w, r.y); ctx.lineTo(r.x + r.w, r.y + t);
      ctx.moveTo(r.x + r.w, r.y + r.h - t); ctx.lineTo(r.x + r.w, r.y + r.h); ctx.lineTo(r.x + r.w - t, r.y + r.h);
      ctx.moveTo(r.x + t, r.y + r.h); ctx.lineTo(r.x, r.y + r.h); ctx.lineTo(r.x, r.y + r.h - t);
      ctx.stroke();

      if (r.w >= (it.minLabelW ?? 26) * k) {
        const fh = Math.round(10.5 * k);
        ctx.font = `bold ${fh}px ui-monospace, Consolas, monospace`;
        const tw = ctx.measureText(it.label).width + 8 * k;
        const th = fh + 5 * k;
        let lx = Math.max(0, Math.min(r.x, W - tw));
        let ly = r.y - th;
        if (ly < 0) ly = r.y + 2 * k;
        ctx.fillStyle = it.color;
        ctx.fillRect(lx, ly, tw, th);
        ctx.fillStyle = '#04110a';
        ctx.fillText(it.label, lx + 4 * k, ly + 2.5 * k);
        lx = 0;
      }
    }

    if (hud) {
      const fh = Math.round(11 * k);
      ctx.font = `bold ${fh}px ui-monospace, Consolas, monospace`;
      const txt = `ИИ-детекция: людей ${persons} • объектов ${objects}`;
      const tw = ctx.measureText(txt).width + 12;
      const hy = H - 68;
      ctx.fillStyle = 'rgba(2,6,23,0.78)';
      ctx.fillRect(12, hy, tw, fh + 8);
      ctx.fillStyle = '#34d399';
      ctx.fillText(txt, 18, hy + 4);
    }
    ctx.restore();
  }

  private drawMainOverlay(): void {
    const ctx = this.overlayCtx;
    if (!ctx) return;
    const W = Math.max(1, this.container.clientWidth);
    const H = Math.max(1, this.container.clientHeight);
    ctx.setTransform(this.overlayDpr, 0, 0, this.overlayDpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const on =
      this.detectMode === 'all' || (this.detectMode === 'cctv' && this.cameraMode !== 'free');
    if (!on) return;
    this.drawDetections(ctx, this.camera, W, H, this.cameraMode, true);
  }

  /** JPEG for Telegram: the rendered camera frame with the same AI rectangles + a camera stamp. */
  private composeCapture(cam: THREE.PerspectiveCamera, viewMode: CameraMode): string {
    const src = this.renderer.domElement;
    if (this.detectMode === 'off') return src.toDataURL('image/jpeg', 0.76);
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d');
    if (!ctx) return src.toDataURL('image/jpeg', 0.76);
    ctx.drawImage(src, 0, 0);
    this.drawDetections(ctx, cam, c.width, c.height, viewMode, false);
    const k = Math.max(0.62, Math.min(2.2, c.width / 900));
    const stamp = `SiteTwin AI • ${viewMode === 'free' ? '3D' : viewMode.toUpperCase().replace('CAM', 'CAM-0')} • AI DETECTION`;
    ctx.font = `bold ${Math.round(12 * k)}px ui-monospace, Consolas, monospace`;
    ctx.textBaseline = 'top';
    const tw = ctx.measureText(stamp).width + 14 * k;
    ctx.fillStyle = 'rgba(2,6,23,0.8)';
    ctx.fillRect(10 * k, c.height - 26 * k, tw, 20 * k);
    ctx.fillStyle = '#34d399';
    ctx.fillText(stamp, 17 * k, c.height - 22 * k);
    return c.toDataURL('image/jpeg', 0.8);
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointermove', this.handlePointerMove);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    this.workers.forEach((w) => w.dispose());
    this.zoneLabels.forEach((z) => z.element.remove());
    this.customLabels.forEach((c) => c.element.remove());
    this.controls.dispose();
    this.envRT.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    dom.remove();
    this.overlayCanvas.remove();
    this.labelRenderer.domElement.remove();
  }
}
