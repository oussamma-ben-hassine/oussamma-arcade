import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Crosshair,
  LogIn,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trophy,
} from 'lucide-react';
import {
  GAME_MODES,
  type FinishedRun,
  type GameMode,
  type SubmitScoreResponse,
} from '../types';
import { sound } from '../lib/audio';

interface SubwayArenaProps {
  mode: GameMode;
  onModeChange: (mode: GameMode) => void;
  highScore: number;
  isAuthenticated: boolean;
  onLoginClick: () => void;
  onRunFinished: (run: FinishedRun) => Promise<SubmitScoreResponse | null>;
}

type Phase = 'idle' | 'playing' | 'paused' | 'ended';
type PowerKind = 'magnet' | 'jetpack' | 'sneakers' | 'x2';

const LANE_X = 2.5;
const TRAIN_H = 2.45;
const TRAIN_W = 2.05;

interface Obstacle {
  id: number;
  kind: 'train' | 'ramp_train' | 'low_barrier' | 'high_barrier';
  lane: number;
  z: number; // front edge (closest to camera, moves toward +Z)
  length: number;
  extraSpeed: number;
  mesh: THREE.Group;
}

interface Coin {
  id: number;
  lane: number;
  y: number;
  z: number;
  collected: boolean;
  mesh: THREE.Mesh;
}

interface PowerUpItem {
  id: number;
  kind: PowerKind;
  lane: number;
  y: number;
  z: number;
  collected: boolean;
  mesh: THREE.Group;
}

export default function SubwayArena({
  mode,
  onModeChange,
  highScore,
  isAuthenticated,
  onLoginClick,
  onRunFinished,
}: SubwayArenaProps) {
  const subwayModes = GAME_MODES.filter((m) => m.game === 'subway');
  const activeMode = mode.startsWith('subway_') ? mode : 'subway_classic';
  const isTurbo = activeMode === 'subway_turbo';

  const mountRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [hudScore, setHudScore] = useState(0);
  const [hudCoins, setHudCoins] = useState(0);
  const [hudMult, setHudMult] = useState(1);
  const [hudBoards, setHudBoards] = useState(3);
  const [activePowers, setActivePowers] = useState<{
    magnet: number;
    jetpack: number;
    sneakers: number;
    x2: number;
    board: number;
  }>({ magnet: 0, jetpack: 0, sneakers: 0, x2: 0, board: 0 });
  const [summary, setSummary] = useState<{
    score: number;
    coins: number;
    mult: number;
    distance: number;
    submitResult: SubmitScoreResponse | null;
    submitting: boolean;
  } | null>(null);

  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const highScoreRef = useRef<number>(highScore);
  highScoreRef.current = highScore;
  const isTurboRef = useRef<boolean>(isTurbo);
  isTurboRef.current = isTurbo;

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  const gameRef = useRef({
    lane: 0,
    visualLane: 0,
    y: 0,
    vy: 0,
    rollTimer: 0,
    invulnTimer: 0,
    speed: 22,
    distance: 0,
    score: 0,
    coins: 0,
    boards: 3,
    nextBoardCoin: 50,
    baseMult: 1,
    magnetTimer: 0,
    jetpackTimer: 0,
    sneakersTimer: 0,
    x2Timer: 0,
    boardTimer: 0,
    obstacles: [] as Obstacle[],
    coinItems: [] as Coin[],
    powerItems: [] as PowerUpItem[],
    nextSpawnZ: -28,
    seq: 1,
    runAnim: 0,
    startTimeMs: 0,
    activeMode: activeMode as GameMode,
    resetRequested: false,
  });

  const moveLane = useCallback((dir: -1 | 1) => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    const next = Math.max(-1, Math.min(1, g.lane + dir));
    if (next !== g.lane) {
      g.lane = next;
      sound.subwayWhoosh(true);
    }
  }, []);

  const triggerJump = useCallback(() => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    if (g.jetpackTimer > 0) return;
    let floorY = 0;
    for (const ob of g.obstacles) {
      if ((ob.kind === 'train' || ob.kind === 'ramp_train') && ob.lane === g.lane) {
        if (ob.z >= -ob.length - 0.6 && ob.z <= 0.6 && g.y >= TRAIN_H - 0.35) {
          floorY = Math.max(floorY, TRAIN_H);
        }
      }
    }
    if (g.y <= floorY + 0.1) {
      g.rollTimer = 0;
      g.vy = g.sneakersTimer > 0 ? 15.8 : 12.2;
      sound.subwayWhoosh(true);
    }
  }, []);

  const triggerRoll = useCallback(() => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    if (g.jetpackTimer > 0) return;
    if (g.y > 0.15) g.vy = -24;
    g.rollTimer = 0.65;
    sound.subwayWhoosh(false);
  }, []);

  const triggerHoverboard = useCallback(() => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    if (g.boardTimer > 0 || g.boards <= 0) return;
    g.boards -= 1;
    g.boardTimer = 15;
    setHudBoards(g.boards);
    sound.subwayPowerup();
  }, []);

  const finishGame = useCallback(async () => {
    const g = gameRef.current;
    setPhase('ended');
    phaseRef.current = 'ended';
    const finalScore = Math.floor(g.score);
    const mult = g.baseMult * (g.x2Timer > 0 ? 2 : 1);
    const durationMs = Math.max(1000, Math.round(performance.now() - g.startTimeMs));

    setSummary({
      score: finalScore,
      coins: g.coins,
      mult,
      distance: Math.floor(g.distance),
      submitResult: null,
      submitting: isAuthenticated,
    });

    if (isAuthenticated && finalScore > 0) {
      try {
        const res = await onRunFinished({
          mode: g.activeMode,
          score: finalScore,
          hits: Math.max(1, g.coins + Math.floor(g.distance / 10)),
          misses: 0,
          max_combo: mult,
          avg_reaction_ms: 0,
          duration_ms: durationMs,
        });
        setSummary((prev) => (prev ? { ...prev, submitResult: res, submitting: false } : prev));
      } catch {
        setSummary((prev) => (prev ? { ...prev, submitting: false } : prev));
      }
    } else {
      setSummary((prev) => (prev ? { ...prev, submitting: false } : prev));
    }
  }, [isAuthenticated, onRunFinished]);

  const startGame = useCallback(() => {
    const g = gameRef.current;
    g.lane = 0;
    g.visualLane = 0;
    g.y = 0;
    g.vy = 0;
    g.rollTimer = 0;
    g.invulnTimer = 0;
    g.speed = isTurboRef.current ? 30 : 22;
    g.distance = 0;
    g.score = 0;
    g.coins = 0;
    g.boards = 3;
    g.nextBoardCoin = 50;
    g.baseMult = isTurboRef.current ? 2 : 1;
    g.magnetTimer = 0;
    g.jetpackTimer = 0;
    g.sneakersTimer = 0;
    g.x2Timer = 0;
    g.boardTimer = 0;
    g.nextSpawnZ = -26;
    g.startTimeMs = performance.now();
    g.activeMode = activeMode;
    g.resetRequested = true;

    setHudScore(0);
    setHudCoins(0);
    setHudMult(g.baseMult);
    setHudBoards(3);
    setActivePowers({ magnet: 0, jetpack: 0, sneakers: 0, x2: 0, board: 0 });
    setSummary(null);
    setPhase('playing');
    phaseRef.current = 'playing';
    sound.subwayPowerup();
  }, [activeMode]);

  // Keyboard bindings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (phaseRef.current !== 'playing' && phaseRef.current !== 'paused') return;
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        moveLane(-1);
        e.preventDefault();
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        moveLane(1);
        e.preventDefault();
      } else if (e.code === 'ArrowUp' || e.code === 'KeyW') {
        triggerJump();
        e.preventDefault();
      } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
        triggerRoll();
        e.preventDefault();
      } else if (e.code === 'Space' || e.code === 'KeyE') {
        triggerHoverboard();
        e.preventDefault();
      } else if (e.code === 'KeyP') {
        setPhase((p) => (p === 'playing' ? 'paused' : p === 'paused' ? 'playing' : p));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moveLane, triggerJump, triggerRoll, triggerHoverboard]);

  // === THREE.JS WEBGL 3D SCENE ===
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#38bdf8');
    scene.fog = new THREE.Fog('#bae6fd', 42, 96);

    const camera = new THREE.PerspectiveCamera(62, 480 / 600, 0.1, 130);
    camera.position.set(0, 3.6, 5.6);
    camera.lookAt(0, 1.4, -12);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(480, 600, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.className = 'galaxia-canvas';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Procedural CanvasTextures for crisp mobile-3D look
    const makeTex = (w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repX = 1, repY = 1) => {
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const c = cv.getContext('2d');
      if (c) draw(c);
      const tex = new THREE.CanvasTexture(cv);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repX, repY);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    const brickTex = makeTex(
      256,
      128,
      (c) => {
        c.fillStyle = '#9a3412';
        c.fillRect(0, 0, 256, 128);
        c.fillStyle = '#7c2d12';
        for (let y = 0; y < 128; y += 16) {
          c.fillRect(0, y, 256, 2);
          const off = (y / 16) % 2 === 0 ? 0 : 16;
          for (let x = off; x < 256; x += 32) c.fillRect(x, y, 2, 16);
        }
        // Colorful street-art graffiti tag
        c.fillStyle = '#22d3ee';
        c.beginPath();
        c.arc(72, 64, 24, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#f43f5e';
        c.fillRect(120, 38, 70, 44);
        c.fillStyle = '#facc15';
        c.font = 'bold 24px sans-serif';
        c.fillText('SURF!', 126, 68);
      },
      12,
      1,
    );

    const ballastTex = makeTex(
      128,
      128,
      (c) => {
        c.fillStyle = '#1e293b';
        c.fillRect(0, 0, 128, 128);
        for (let i = 0; i < 180; i++) {
          c.fillStyle = i % 3 === 0 ? '#334155' : i % 3 === 1 ? '#0f172a' : '#475569';
          c.fillRect((i * 37) % 128, (i * 53) % 128, 4, 4);
        }
      },
      2,
      40,
    );

    // Lighting
    const hemiLight = new THREE.HemisphereLight('#ffffff', '#334155', 1.15);
    scene.add(hemiLight);

    const dirLight = new THREE.DirectionalLight('#fffbeb', 1.35);
    dirLight.position.set(12, 24, 14);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 1;
    dirLight.shadow.camera.far = 70;
    dirLight.shadow.camera.left = -16;
    dirLight.shadow.camera.right = 16;
    dirLight.shadow.camera.top = 20;
    dirLight.shadow.camera.bottom = -20;
    scene.add(dirLight);

    // Ground & 3 Track Beds
    const groundGeo = new THREE.PlaneGeometry(24, 140);
    const groundMat = new THREE.MeshLambertMaterial({ color: '#334155' });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, 0, -45);
    ground.receiveShadow = true;
    scene.add(ground);

    const ballastGeo = new THREE.PlaneGeometry(2.15, 140);
    const ballastMat = new THREE.MeshLambertMaterial({ map: ballastTex });
    const railGeo = new THREE.BoxGeometry(0.08, 0.08, 140);
    const railMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.75, roughness: 0.25 });

    for (const lane of [-1, 0, 1]) {
      const bed = new THREE.Mesh(ballastGeo, ballastMat);
      bed.rotation.x = -Math.PI / 2;
      bed.position.set(lane * LANE_X, 0.01, -45);
      bed.receiveShadow = true;
      scene.add(bed);

      for (const rOff of [-0.65, 0.65]) {
        const rail = new THREE.Mesh(railGeo, railMat);
        rail.position.set(lane * LANE_X + rOff, 0.05, -45);
        scene.add(rail);
      }
    }

    // Scrolling Sleepers
    const sleeperGroup = new THREE.Group();
    const sleeperGeo = new THREE.BoxGeometry(1.65, 0.05, 0.28);
    const sleeperMat = new THREE.MeshLambertMaterial({ color: '#78350f' });
    for (let z = 6; z > -92; z -= 2) {
      for (const lane of [-1, 0, 1]) {
        const s = new THREE.Mesh(sleeperGeo, sleeperMat);
        s.position.set(lane * LANE_X, 0.025, z);
        sleeperGroup.add(s);
      }
    }
    scene.add(sleeperGroup);

    // Side Textured Brick & Graffiti Walls + Overhead Catenary Arches
    const wallGroup = new THREE.Group();
    const wallGeo = new THREE.BoxGeometry(1.2, 4.2, 110);
    const wallMat = new THREE.MeshLambertMaterial({ map: brickTex });
    const leftWall = new THREE.Mesh(wallGeo, wallMat);
    leftWall.position.set(-4.9, 2.1, -40);
    wallGroup.add(leftWall);
    const rightWall = new THREE.Mesh(wallGeo, wallMat);
    rightWall.position.set(4.9, 2.1, -40);
    wallGroup.add(rightWall);

    const archGroup = new THREE.Group();
    const pillarGeo = new THREE.BoxGeometry(0.22, 4.6, 0.22);
    const beamGeo = new THREE.BoxGeometry(9.6, 0.22, 0.22);
    const steelMat = new THREE.MeshStandardMaterial({ color: '#64748b', metalness: 0.5, roughness: 0.4 });

    for (let i = 0; i < 6; i++) {
      const z = 4 - i * 16;
      const lp = new THREE.Mesh(pillarGeo, steelMat);
      lp.position.set(-4.2, 2.3, z);
      archGroup.add(lp);
      const rp = new THREE.Mesh(pillarGeo, steelMat);
      rp.position.set(4.2, 2.3, z);
      archGroup.add(rp);
      const bm = new THREE.Mesh(beamGeo, steelMat);
      bm.position.set(0, 4.6, z);
      archGroup.add(bm);
    }
    scene.add(wallGroup);
    scene.add(archGroup);

    // Distant City Skyline
    const cityColors = ['#0284c7', '#0369a1', '#1d4ed8', '#1e40af'];
    for (let i = 0; i < 16; i++) {
      const bh = 8 + (i % 4) * 5;
      const bMesh = new THREE.Mesh(
        new THREE.BoxGeometry(5.5, bh, 5.5),
        new THREE.MeshLambertMaterial({ color: cityColors[i % cityColors.length] }),
      );
      const side = i % 2 === 0 ? -1 : 1;
      bMesh.position.set(side * (9 + (i % 3) * 4), bh / 2, -25 - i * 5);
      scene.add(bMesh);
    }

    // === 3D SMOOTH ARTICULATED JAKE CHARACTER ===
    const jake = new THREE.Group();
    const skinMat = new THREE.MeshLambertMaterial({ color: '#fed7aa' });
    const capMat = new THREE.MeshLambertMaterial({ color: '#ef4444' });
    const hoodieMat = new THREE.MeshLambertMaterial({ color: '#0ea5e9' });
    const jeansMat = new THREE.MeshLambertMaterial({ color: '#1d4ed8' });
    const shoeMat = new THREE.MeshLambertMaterial({ color: '#ef4444' });
    const whiteMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.42, 6, 12), hoodieMat);
    torso.position.y = 1.05;
    torso.castShadow = true;
    jake.add(torso);

    // Backpack
    const pack = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.44, 0.2),
      new THREE.MeshLambertMaterial({ color: '#f97316' }),
    );
    pack.position.set(0, 1.08, 0.26);
    jake.add(pack);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 14, 14), skinMat);
    head.position.y = 1.62;
    head.castShadow = true;
    jake.add(head);

    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), capMat);
    cap.position.y = 1.66;
    jake.add(cap);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.04, 12, 1, false, 0, Math.PI), whiteMat);
    brim.position.set(0, 1.65, 0.16);
    jake.add(brim);

    const leftArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.42, 4, 8), hoodieMat);
    leftArm.position.set(-0.38, 1.02, 0);
    jake.add(leftArm);
    const rightArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.42, 4, 8), hoodieMat);
    rightArm.position.set(0.38, 1.02, 0);
    jake.add(rightArm);

    const leftLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.42, 4, 8), jeansMat);
    leftLeg.position.set(-0.16, 0.38, 0);
    jake.add(leftLeg);
    const rightLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.42, 4, 8), jeansMat);
    rightLeg.position.set(0.16, 0.38, 0);
    jake.add(rightLeg);

    const leftShoe = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.13, 0.34), shoeMat);
    leftShoe.position.set(0, -0.32, -0.04);
    leftLeg.add(leftShoe);
    const rightShoe = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.13, 0.34), shoeMat);
    rightShoe.position.set(0, -0.32, -0.04);
    rightLeg.add(rightShoe);

    // Hoverboard mesh
    const boardMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.32, 1.1, 6, 12),
      new THREE.MeshStandardMaterial({ color: '#06b6d4', emissive: '#0891b2', emissiveIntensity: 0.45 }),
    );
    boardMesh.rotation.x = Math.PI / 2;
    boardMesh.scale.set(1.2, 1, 0.2);
    boardMesh.position.y = 0.06;
    boardMesh.visible = false;
    jake.add(boardMesh);

    // Jetpack mesh
    const jetpackMesh = new THREE.Group();
    const tankGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.55, 10);
    const tankMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.6 });
    const tL = new THREE.Mesh(tankGeo, tankMat);
    tL.position.set(-0.16, 1.05, 0.24);
    const tR = new THREE.Mesh(tankGeo, tankMat);
    tR.position.set(0.16, 1.05, 0.24);
    const flameGeo = new THREE.ConeGeometry(0.12, 0.45, 8);
    const flameMat = new THREE.MeshBasicMaterial({ color: '#f97316' });
    const fL = new THREE.Mesh(flameGeo, flameMat);
    fL.rotation.x = Math.PI;
    fL.position.set(-0.16, 0.58, 0.24);
    const fR = new THREE.Mesh(flameGeo, flameMat);
    fR.rotation.x = Math.PI;
    fR.position.set(0.16, 0.58, 0.24);
    jetpackMesh.add(tL, tR, fL, fR);
    jetpackMesh.visible = false;
    jake.add(jetpackMesh);

    scene.add(jake);

    // Inspector & Dog chasing behind at start
    const chaserGroup = new THREE.Group();
    const inspBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 1.1, 0.4),
      new THREE.MeshLambertMaterial({ color: '#1e3a8a' }),
    );
    inspBody.position.set(-0.3, 0.75, 2.2);
    const inspHead = new THREE.Mesh(new THREE.SphereGeometry(0.25, 10, 10), skinMat);
    inspHead.position.set(-0.3, 1.5, 2.2);
    const dogBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.36, 0.7),
      new THREE.MeshLambertMaterial({ color: '#92400e' }),
    );
    dogBody.position.set(0.45, 0.3, 2.1);
    chaserGroup.add(inspBody, inspHead, dogBody);
    scene.add(chaserGroup);

    // Shared geometries for dynamic entities
    const coinGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.1, 14);
    coinGeo.rotateX(Math.PI / 2);
    const coinMat = new THREE.MeshStandardMaterial({
      color: '#facc15',
      emissive: '#ca8a04',
      emissiveIntensity: 0.35,
      metalness: 0.5,
      roughness: 0.25,
    });

    const trainSideTex = makeTex(
      256,
      128,
      (c) => {
        c.fillStyle = '#1e293b';
        c.fillRect(0, 0, 256, 128);
        c.fillStyle = '#e2e8f0';
        c.fillRect(0, 62, 256, 16);
        for (let x = 14; x < 240; x += 48) {
          c.fillStyle = '#38bdf8';
          c.fillRect(x, 20, 34, 30);
          c.fillStyle = 'rgba(255,255,255,0.35)';
          c.fillRect(x + 3, 23, 10, 24);
        }
      },
      2,
      1,
    );

    const createTrainMesh = (length: number, isRamp: boolean, colorHex: string, accentHex: string) => {
      const grp = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(TRAIN_W, TRAIN_H - 0.18, length),
        [
          new THREE.MeshLambertMaterial({ map: trainSideTex, color: colorHex }),
          new THREE.MeshLambertMaterial({ map: trainSideTex, color: colorHex }),
          new THREE.MeshLambertMaterial({ color: '#cbd5e1' }),
          new THREE.MeshLambertMaterial({ color: '#0f172a' }),
          new THREE.MeshLambertMaterial({ color: colorHex }),
          new THREE.MeshLambertMaterial({ color: colorHex }),
        ],
      );
      body.position.set(0, (TRAIN_H - 0.18) / 2, -length / 2);
      body.castShadow = true;
      body.receiveShadow = true;
      grp.add(body);

      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(TRAIN_W * 0.92, 0.2, length),
        new THREE.MeshLambertMaterial({ color: '#e2e8f0' }),
      );
      roof.position.set(0, TRAIN_H - 0.08, -length / 2);
      roof.receiveShadow = true;
      grp.add(roof);

      // Front windshield & headlights (facing +Z toward camera)
      const wind = new THREE.Mesh(
        new THREE.PlaneGeometry(TRAIN_W * 0.76, 0.7),
        new THREE.MeshBasicMaterial({ color: '#0f172a' }),
      );
      wind.position.set(0, TRAIN_H * 0.68, 0.01);
      grp.add(wind);

      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(TRAIN_W + 0.02, 0.24, length + 0.02),
        new THREE.MeshLambertMaterial({ color: accentHex }),
      );
      stripe.position.set(0, TRAIN_H * 0.38, -length / 2);
      grp.add(stripe);

      const hlGeo = new THREE.CircleGeometry(0.16, 10);
      const hlMat = new THREE.MeshBasicMaterial({ color: '#fef08a' });
      const hl1 = new THREE.Mesh(hlGeo, hlMat);
      hl1.position.set(-0.56, 0.45, 0.02);
      const hl2 = new THREE.Mesh(hlGeo, hlMat);
      hl2.position.set(0.56, 0.45, 0.02);
      grp.add(hl1, hl2);

      if (isRamp) {
        const rampLen = 3.2;
        const ramp = new THREE.Mesh(
          new THREE.BoxGeometry(TRAIN_W * 0.92, 0.16, rampLen),
          new THREE.MeshLambertMaterial({ color: '#facc15' }),
        );
        ramp.rotation.x = Math.atan2(TRAIN_H, rampLen);
        ramp.position.set(0, TRAIN_H / 2, rampLen / 2);
        grp.add(ramp);
      }

      return grp;
    };

    const createBarrierMesh = (isHigh: boolean) => {
      const grp = new THREE.Group();
      if (!isHigh) {
        const bar = new THREE.Mesh(
          new THREE.BoxGeometry(2.0, 0.65, 0.24),
          new THREE.MeshLambertMaterial({ color: '#ef4444' }),
        );
        bar.position.y = 0.72;
        bar.castShadow = true;
        grp.add(bar);
        const legGeo = new THREE.BoxGeometry(0.16, 0.55, 0.24);
        const legMat = new THREE.MeshLambertMaterial({ color: '#cbd5e1' });
        const l1 = new THREE.Mesh(legGeo, legMat);
        l1.position.set(-0.8, 0.27, 0);
        const l2 = new THREE.Mesh(legGeo, legMat);
        l2.position.set(0.8, 0.27, 0);
        grp.add(l1, l2);
      } else {
        const postGeo = new THREE.BoxGeometry(0.16, 2.3, 0.2);
        const postMat = new THREE.MeshLambertMaterial({ color: '#cbd5e1' });
        const p1 = new THREE.Mesh(postGeo, postMat);
        p1.position.set(-0.92, 1.15, 0);
        const p2 = new THREE.Mesh(postGeo, postMat);
        p2.position.set(0.92, 1.15, 0);
        const sign = new THREE.Mesh(
          new THREE.BoxGeometry(2.1, 0.78, 0.24),
          new THREE.MeshLambertMaterial({ color: '#facc15' }),
        );
        sign.position.y = 1.95;
        sign.castShadow = true;
        grp.add(p1, p2, sign);
      }
      return grp;
    };

    const spawnPattern = (zStart: number) => {
      const g = gameRef.current;
      const lanes = [-1, 0, 1];
      const themes = [
        { c: '#2563eb', a: '#60a5fa' },
        { c: '#dc2626', a: '#fbbf24' },
        { c: '#16a34a', a: '#86efac' },
      ];
      const r = Math.random();
      if (r < 0.45) {
        const blocked = Math.random() < 0.45 ? 2 : 1;
        const shuf = [...lanes].sort(() => Math.random() - 0.5);
        for (let i = 0; i < blocked; i++) {
          const lane = shuf[i];
          const isRamp = Math.random() < 0.48;
          const th = themes[Math.floor(Math.random() * themes.length)];
          const len = 14 + Math.random() * 6;
          const mesh = createTrainMesh(len, isRamp, th.c, th.a);
          mesh.position.set(lane * LANE_X, 0, zStart);
          scene.add(mesh);
          g.obstacles.push({
            id: g.seq++,
            kind: isRamp ? 'ramp_train' : 'train',
            lane,
            z: zStart,
            length: len,
            extraSpeed: isRamp ? 0 : Math.random() < 0.35 ? 6 : 0,
            mesh,
          });
          if (isRamp || Math.random() < 0.5) {
            for (let cz = -2; cz > -len + 2; cz -= 2.4) {
              const cm = new THREE.Mesh(coinGeo, coinMat);
              cm.position.set(lane * LANE_X, TRAIN_H + 0.55, zStart + cz);
              scene.add(cm);
              g.coinItems.push({
                id: g.seq++,
                lane,
                y: TRAIN_H + 0.55,
                z: zStart + cz,
                collected: false,
                mesh: cm,
              });
            }
          }
        }
        const free = shuf[blocked];
        if (free !== undefined) {
          for (let cz = 0; cz > -12; cz -= 2.4) {
            const cm = new THREE.Mesh(coinGeo, coinMat);
            cm.position.set(free * LANE_X, 0.55, zStart + cz);
            scene.add(cm);
            g.coinItems.push({
              id: g.seq++,
              lane: free,
              y: 0.55,
              z: zStart + cz,
              collected: false,
              mesh: cm,
            });
          }
        }
        g.nextSpawnZ = zStart - 25;
      } else if (r < 0.8) {
        const shuf = [...lanes].sort(() => Math.random() - 0.5);
        for (let i = 0; i < 2; i++) {
          const isHigh = Math.random() < 0.45;
          const mesh = createBarrierMesh(isHigh);
          mesh.position.set(shuf[i] * LANE_X, 0, zStart);
          scene.add(mesh);
          g.obstacles.push({
            id: g.seq++,
            kind: isHigh ? 'high_barrier' : 'low_barrier',
            lane: shuf[i],
            z: zStart,
            length: 0.6,
            extraSpeed: 0,
            mesh,
          });
        }
        g.nextSpawnZ = zStart - 19;
      } else {
        const lane = lanes[Math.floor(Math.random() * 3)];
        for (let cz = 0; cz > -10; cz -= 2.2) {
          const cm = new THREE.Mesh(coinGeo, coinMat);
          cm.position.set(lane * LANE_X, 0.55, zStart + cz);
          scene.add(cm);
          g.coinItems.push({
            id: g.seq++,
            lane,
            y: 0.55,
            z: zStart + cz,
            collected: false,
            mesh: cm,
          });
        }
        if (Math.random() < 0.6) {
          const kinds: PowerKind[] = ['magnet', 'jetpack', 'sneakers', 'x2'];
          const kind = kinds[Math.floor(Math.random() * kinds.length)];
          const pLane = lanes[(lanes.indexOf(lane) + 1) % 3];
          const pGrp = new THREE.Group();
          const col =
            kind === 'magnet'
              ? '#ef4444'
              : kind === 'jetpack'
                ? '#f97316'
                : kind === 'sneakers'
                  ? '#22c55e'
                  : '#2563eb';
          const orb = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.45, 0),
            new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.45 }),
          );
          pGrp.add(orb);
          pGrp.position.set(pLane * LANE_X, 0.8, zStart - 4);
          scene.add(pGrp);
          g.powerItems.push({
            id: g.seq++,
            kind,
            lane: pLane,
            y: 0.8,
            z: zStart - 4,
            collected: false,
            mesh: pGrp,
          });
        }
        g.nextSpawnZ = zStart - 18;
      }
    };

    const spawnSkyCoins = () => {
      const g = gameRef.current;
      for (let z = -14; z >= -68; z -= 3) {
        const lane = Math.max(-1, Math.min(1, Math.round(Math.sin(z * 0.25))));
        const cm = new THREE.Mesh(coinGeo, coinMat);
        cm.position.set(lane * LANE_X, 4.2, z);
        scene.add(cm);
        g.coinItems.push({
          id: g.seq++,
          lane,
          y: 4.2,
          z,
          collected: false,
          mesh: cm,
        });
      }
    };

    let rafId = 0;
    let lastTime = performance.now();

    const animate = (now: number) => {
      const dt = Math.min(0.04, (now - lastTime) / 1000);
      lastTime = now;

      const g = gameRef.current;

      if (g.resetRequested) {
        g.resetRequested = false;
        for (const ob of g.obstacles) scene.remove(ob.mesh);
        for (const c of g.coinItems) scene.remove(c.mesh);
        for (const p of g.powerItems) scene.remove(p.mesh);
        g.obstacles = [];
        g.coinItems = [];
        g.powerItems = [];
      }

      if (phaseRef.current === 'playing') {
        const maxSpd = isTurboRef.current ? 46 : 38;
        g.speed = Math.min(maxSpd, g.speed + dt * (isTurboRef.current ? 0.45 : 0.3));
        g.distance += g.speed * dt;
        g.runAnim += dt * g.speed * 0.55;
        g.baseMult = (isTurboRef.current ? 2 : 1) + Math.floor(g.distance / 280);
        const totalMult = g.baseMult * (g.x2Timer > 0 ? 2 : 1);
        g.score += g.speed * dt * totalMult * 1.4;

        setHudScore(Math.floor(g.score));
        setHudMult(totalMult);

        if (g.rollTimer > 0) g.rollTimer = Math.max(0, g.rollTimer - dt);
        if (g.invulnTimer > 0) g.invulnTimer = Math.max(0, g.invulnTimer - dt);
        if (g.magnetTimer > 0) g.magnetTimer = Math.max(0, g.magnetTimer - dt);
        if (g.jetpackTimer > 0) g.jetpackTimer = Math.max(0, g.jetpackTimer - dt);
        if (g.sneakersTimer > 0) g.sneakersTimer = Math.max(0, g.sneakersTimer - dt);
        if (g.x2Timer > 0) g.x2Timer = Math.max(0, g.x2Timer - dt);
        if (g.boardTimer > 0) g.boardTimer = Math.max(0, g.boardTimer - dt);

        setActivePowers({
          magnet: Math.ceil(g.magnetTimer),
          jetpack: Math.ceil(g.jetpackTimer),
          sneakers: Math.ceil(g.sneakersTimer),
          x2: Math.ceil(g.x2Timer),
          board: Math.ceil(g.boardTimer),
        });

        // Scroll sleepers & arches
        sleeperGroup.position.z = (sleeperGroup.position.z + g.speed * dt) % 2;
        archGroup.position.z = (archGroup.position.z + g.speed * dt) % 16;

        // Smooth lane
        g.visualLane += (g.lane - g.visualLane) * Math.min(1, dt * 15);

        // Vertical physics
        if (g.jetpackTimer > 0) {
          g.y += (4.0 - g.y) * Math.min(1, dt * 7);
          g.vy = 0;
        } else {
          let floorY = 0;
          for (const ob of g.obstacles) {
            if ((ob.kind === 'train' || ob.kind === 'ramp_train') && ob.lane === g.lane) {
              const inTrain = ob.z >= -0.4 && ob.z - ob.length <= 0.4;
              if (ob.kind === 'ramp_train' && ob.z >= 0 && ob.z <= 3.2) {
                const frac = Math.max(0, Math.min(1, (3.2 - ob.z) / 3.2));
                floorY = Math.max(floorY, frac * TRAIN_H);
              } else if (inTrain && g.y >= TRAIN_H - 0.4) {
                floorY = Math.max(floorY, TRAIN_H);
              }
            }
          }
          g.vy -= 34 * dt;
          g.y += g.vy * dt;
          if (g.y <= floorY) {
            g.y = floorY;
            g.vy = 0;
          }
        }

        // Spawn ahead
        g.nextSpawnZ += g.speed * dt;
        while (g.nextSpawnZ > -85) {
          spawnPattern(Math.min(-60, g.nextSpawnZ));
        }

        // Move & check Obstacles
        const nextObs: Obstacle[] = [];
        let crashed = false;
        for (const ob of g.obstacles) {
          ob.z += (g.speed + ob.extraSpeed) * dt;
          ob.mesh.position.z = ob.z;
          if (ob.z - ob.length > 8) {
            scene.remove(ob.mesh);
            continue;
          }

          if (g.jetpackTimer <= 0 && g.invulnTimer <= 0 && ob.lane === g.lane) {
            const zHit = ob.z >= -0.45 && ob.z - ob.length <= 0.45;
            if (zHit) {
              let hit = false;
              if (ob.kind === 'train') {
                if (g.y < TRAIN_H - 0.35) hit = true;
              } else if (ob.kind === 'ramp_train') {
                if (ob.z > 0.3 && g.y < TRAIN_H - 0.35) hit = true;
              } else if (ob.kind === 'low_barrier') {
                if (g.y < 1.05) hit = true;
              } else if (ob.kind === 'high_barrier') {
                if (g.rollTimer <= 0 && g.y < 1.65) hit = true;
              }

              if (hit) {
                if (g.boardTimer > 0) {
                  g.boardTimer = 0;
                  g.invulnTimer = 1.6;
                  sound.subwayCrash(true);
                  scene.remove(ob.mesh);
                  continue;
                } else {
                  crashed = true;
                  sound.subwayCrash(false);
                }
              }
            }
          }
          nextObs.push(ob);
        }
        g.obstacles = nextObs;
        if (crashed) finishGame();

        // Coins
        const nextCoins: Coin[] = [];
        for (const c of g.coinItems) {
          c.z += g.speed * dt;
          c.mesh.rotation.y += dt * 4.5;
          if (g.magnetTimer > 0 && c.z > -16 && c.z < 2) {
            c.lane += (g.lane - c.lane) * Math.min(1, dt * 12);
            c.y += (g.y + 0.8 - c.y) * Math.min(1, dt * 12);
          }
          c.mesh.position.set(c.lane * LANE_X, c.y, c.z);

          if (c.z > 6 || c.collected) {
            scene.remove(c.mesh);
            continue;
          }
          if (
            Math.abs(c.z) < 1.2 &&
            Math.abs(c.lane - g.visualLane) < 0.65 &&
            Math.abs(c.y - (g.y + 0.8)) < 1.2
          ) {
            c.collected = true;
            g.coins += 1;
            g.score += 10 * totalMult;
            setHudCoins(g.coins);
            if (g.coins >= g.nextBoardCoin) {
              g.boards += 1;
              g.nextBoardCoin += 50;
              setHudBoards(g.boards);
              sound.extraLife();
            } else {
              sound.subwayCoin();
            }
            scene.remove(c.mesh);
            continue;
          }
          nextCoins.push(c);
        }
        g.coinItems = nextCoins;

        // PowerUps
        const nextPowers: PowerUpItem[] = [];
        for (const p of g.powerItems) {
          p.z += g.speed * dt;
          p.mesh.rotation.y += dt * 3;
          p.mesh.position.set(p.lane * LANE_X, p.y + Math.sin(now * 0.005) * 0.18, p.z);
          if (p.z > 6 || p.collected) {
            scene.remove(p.mesh);
            continue;
          }
          if (
            Math.abs(p.z) < 1.25 &&
            Math.abs(p.lane - g.visualLane) < 0.65 &&
            Math.abs(p.y - (g.y + 0.8)) < 1.3
          ) {
            p.collected = true;
            if (p.kind === 'magnet') g.magnetTimer = 8;
            else if (p.kind === 'jetpack') {
              g.jetpackTimer = 6;
              spawnSkyCoins();
            } else if (p.kind === 'sneakers') g.sneakersTimer = 8;
            else if (p.kind === 'x2') g.x2Timer = 8;
            sound.subwayPowerup();
            scene.remove(p.mesh);
            continue;
          }
          nextPowers.push(p);
        }
        g.powerItems = nextPowers;
      }

      // Animate Jake & Camera
      jake.position.set(g.visualLane * LANE_X, g.y, 0);
      jake.scale.y = g.rollTimer > 0 ? 0.52 : 1;
      jake.visible = g.invulnTimer <= 0 || Math.floor(g.invulnTimer * 14) % 2 === 0;
      boardMesh.visible = g.boardTimer > 0;
      jetpackMesh.visible = g.jetpackTimer > 0;

      const swing = g.y > 0.15 || g.rollTimer > 0 ? 0 : Math.sin(g.runAnim) * 0.65;
      leftLeg.rotation.x = swing;
      rightLeg.rotation.x = -swing;
      leftArm.rotation.x = -swing * 0.8;
      rightArm.rotation.x = swing * 0.8;

      chaserGroup.visible = g.distance < 110;
      chaserGroup.position.x = g.visualLane * LANE_X;

      camera.position.x += (g.visualLane * LANE_X * 0.55 - camera.position.x) * Math.min(1, dt * 8);
      camera.position.y += (3.6 + g.y * 0.72 - camera.position.y) * Math.min(1, dt * 8);
      camera.lookAt(g.visualLane * LANE_X * 0.35, 1.3 + g.y * 0.55, -14);

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);
    return () => {
      cancelAnimationFrame(rafId);
      renderer.dispose();
    };
  }, [finishGame]);

  const handleTouchStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'playing') return;
    const now = performance.now();
    if (now - lastTapRef.current < 260) triggerHoverboard();
    lastTapRef.current = now;
    touchStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleTouchMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'playing' || !touchStartRef.current) return;
    const dx = e.clientX - touchStartRef.current.x;
    const dy = e.clientY - touchStartRef.current.y;
    if (Math.abs(dx) > 24 || Math.abs(dy) > 24) {
      if (Math.abs(dx) > Math.abs(dy)) moveLane(dx > 0 ? 1 : -1);
      else if (dy < 0) triggerJump();
      else triggerRoll();
      touchStartRef.current = null;
    }
  };

  return (
    <section className="arena-section">
      {/* Mode bar */}
      <div className="mode-bar">
        {subwayModes.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`mode-pill ${activeMode === m.id ? 'active' : ''}`}
            disabled={phase === 'playing'}
            onClick={() => onModeChange(m.id)}
          >
            <span className="mode-pill-title">{m.label}</span>
            <span className="mode-pill-badge">{m.shortLabel}</span>
          </button>
        ))}
      </div>

      {/* Live HUD */}
      <div className="hud-bar">
        <div className="hud-item">
          <span className="hud-label">Score</span>
          <strong className="hud-val mono">{hudScore.toLocaleString('fr-FR')}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Pièces</span>
          <strong className="hud-val mono text-gold">{hudCoins}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Multi</span>
          <strong className="hud-val mono text-cyan">x{hudMult}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Boards</span>
          <strong className="hud-val mono">🛹 {hudBoards}</strong>
        </div>
        {(phase === 'playing' || phase === 'paused') && (
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setPhase((p) => (p === 'playing' ? 'paused' : 'playing'))}
          >
            {phase === 'paused' ? <Play size={14} /> : <Pause size={14} />}
            {phase === 'paused' ? 'Reprendre' : 'Pause'}
          </button>
        )}
      </div>

      {/* Active Power-Up Badges */}
      {phase === 'playing' &&
        (activePowers.magnet > 0 ||
          activePowers.jetpack > 0 ||
          activePowers.sneakers > 0 ||
          activePowers.x2 > 0 ||
          activePowers.board > 0) && (
          <div className="subway-powers">
            {activePowers.board > 0 && <span className="power-pill cyan">🛹 {activePowers.board}s</span>}
            {activePowers.jetpack > 0 && <span className="power-pill orange">🚀 {activePowers.jetpack}s</span>}
            {activePowers.magnet > 0 && <span className="power-pill red">🧲 {activePowers.magnet}s</span>}
            {activePowers.sneakers > 0 && <span className="power-pill green">👟 {activePowers.sneakers}s</span>}
            {activePowers.x2 > 0 && <span className="power-pill blue">2x {activePowers.x2}s</span>}
          </div>
        )}

      {/* Three.js WebGL 3D Stage */}
      <div
        className="galaxia-stage-wrap"
        onPointerDown={handleTouchStart}
        onPointerMove={handleTouchMove}
        onPointerUp={() => {
          touchStartRef.current = null;
        }}
      >
        <div ref={mountRef} style={{ width: '100%', aspectRatio: '480 / 600' }} />

        {phase === 'idle' && (
          <div className="arena-overlay">
            <div className="overlay-card">
              <div className="overlay-badge">
                <Sparkles size={14} /> 3D WEBGL · ENDLESS RUNNER
              </div>
              <h2>Subway Surfers 3D</h2>
              <p>
                Esquive les <strong>trains 3D</strong>, monte sur les rampes, glisse sous les
                portiques et attrape <strong>Aimant, Jetpack, Super Baskets</strong> et{' '}
                <strong>Hoverboards</strong> !
              </p>
              <button type="button" className="btn-primary btn-lg" onClick={startGame}>
                <Play size={18} /> TAP TO RUN
              </button>
              <p className="galaxia-keys-hint">
                Swipe / Clavier : <code>←</code> <code>→</code> voie • <code>↑</code> saut •{' '}
                <code>↓</code> roulade • <code>Espace</code> / double-tap Hoverboard
              </p>
            </div>
          </div>
        )}

        {phase === 'paused' && (
          <div className="arena-overlay">
            <div className="overlay-card">
              <h2>PAUSE</h2>
              <p>Appuie sur P ou clique ci-dessous pour reprendre la course.</p>
              <div className="overlay-actions">
                <button type="button" className="btn-primary" onClick={() => setPhase('playing')}>
                  <Play size={16} /> Reprendre
                </button>
                <button type="button" className="btn-ghost" onClick={startGame}>
                  <RotateCcw size={16} /> Recommencer
                </button>
              </div>
            </div>
          </div>
        )}

        {phase === 'ended' && summary && (
          <div className="arena-overlay">
            <div className="overlay-card result-card">
              <div className="overlay-badge">
                {summary.submitResult?.is_new_champion ? (
                  <>
                    <Trophy size={14} /> NOUVEAU RECORD GLOBAL !
                  </>
                ) : summary.submitResult?.is_personal_best ? (
                  <>
                    <Sparkles size={14} /> RECORD PERSONNEL !
                  </>
                ) : (
                  <>
                    <Crosshair size={14} /> BUSTED !
                  </>
                )}
              </div>

              <div className="final-score mono">
                {summary.score.toLocaleString('fr-FR')}
                <span>pts</span>
              </div>

              <div className="result-stats">
                <div>
                  <small>Distance</small>
                  <strong className="mono">{summary.distance}m</strong>
                </div>
                <div>
                  <small>Pièces</small>
                  <strong className="mono">🪙 {summary.coins}</strong>
                </div>
                <div>
                  <small>Multi</small>
                  <strong className="mono">x{summary.mult}</strong>
                </div>
                <div>
                  <small>Record</small>
                  <strong className="mono">{Math.max(highScoreRef.current, summary.score)}</strong>
                </div>
              </div>

              {isAuthenticated ? (
                <div className="sync-status">
                  {summary.submitting ? (
                    'Enregistrement du score sur arcade.oussamma.tn…'
                  ) : summary.submitResult ? (
                    <>
                      Score enregistré • Classement actuel :{' '}
                      <strong>#{summary.submitResult.rank}</strong>
                    </>
                  ) : (
                    'Score enregistré.'
                  )}
                </div>
              ) : (
                <div className="auth-prompt">
                  <p>Connecte-toi avec oussamma.tn pour sauvegarder ton score au classement.</p>
                  <button type="button" className="btn-ghost" onClick={onLoginClick}>
                    <LogIn size={15} /> Connexion SSO
                  </button>
                </div>
              )}

              <div className="overlay-actions">
                <button type="button" className="btn-primary" onClick={startGame}>
                  <RotateCcw size={16} /> Rejouer
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Quick On-Screen Controls */}
      <div className="galaxia-pad">
        <div className="galaxia-pad-move">
          <button type="button" className="arcade-btn" onPointerDown={() => moveLane(-1)}>
            ◀
          </button>
          <button type="button" className="arcade-btn" onPointerDown={triggerRoll}>
            ▼
          </button>
          <button type="button" className="arcade-btn" onPointerDown={triggerJump}>
            ▲
          </button>
          <button type="button" className="arcade-btn" onPointerDown={() => moveLane(1)}>
            ▶
          </button>
        </div>
        <button type="button" className="arcade-btn fire" onPointerDown={triggerHoverboard}>
          🛹 {hudBoards}
        </button>
      </div>
    </section>
  );
}
