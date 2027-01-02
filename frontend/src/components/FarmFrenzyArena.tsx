import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  LogIn,
  Maximize2,
  Minimize2,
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

interface FarmFrenzyArenaProps {
  mode: GameMode;
  onModeChange: (mode: GameMode) => void;
  highScore: number;
  isAuthenticated: boolean;
  onLoginClick: () => void;
  onRunFinished: (run: FinishedRun) => Promise<SubmitScoreResponse | null>;
}

type Phase = 'idle' | 'playing' | 'paused' | 'ended';
type AnimalKind = 'chicken' | 'sheep' | 'cow' | 'cat' | 'dog';
type ItemKind = 'egg' | 'powder' | 'cake' | 'wool' | 'cloth' | 'milk' | 'cheese' | 'bear';

interface Animal {
  id: number;
  kind: AnimalKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hunger: number; // 0..100
  prodTimer: number;
}

interface GrassPatch {
  id: number;
  x: number;
  y: number;
  amount: number; // 0..100
}

interface DroppedItem {
  id: number;
  kind: ItemKind;
  x: number;
  y: number;
  life: number;
}

interface Bear {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  caged: boolean;
  life: number;
}

interface Building {
  id: 'eggery' | 'bakery' | 'spinnery' | 'dairy';
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  input: ItemKind;
  output: ItemKind;
  cost: number;
  built: boolean;
  progress: number; // 0..1
  processing: boolean;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

interface LevelGoal {
  title: string;
  startMoney: number;
  targetMoney?: number;
  items?: Partial<Record<ItemKind, number>>;
  animals?: Partial<Record<AnimalKind, number>>;
  bearInterval: number;
}

const LEVELS: LevelGoal[] = [
  {
    title: 'Niveau 1 : Premiers œufs',
    startMoney: 150,
    items: { egg: 4 },
    targetMoney: 140,
    bearInterval: 26,
  },
  {
    title: 'Niveau 2 : Poudre d’œufs',
    startMoney: 300,
    items: { powder: 2 },
    animals: { chicken: 2 },
    bearInterval: 22,
  },
  {
    title: 'Niveau 3 : La Boulangerie',
    startMoney: 480,
    items: { cake: 2 },
    animals: { sheep: 1 },
    bearInterval: 20,
  },
  {
    title: 'Niveau 4 : Laine & Fromage',
    startMoney: 650,
    items: { cloth: 1, cheese: 1 },
    bearInterval: 18,
  },
  {
    title: 'Niveau 5 : Grande Ferme !',
    startMoney: 900,
    items: { cake: 2, cheese: 2 },
    targetMoney: 1200,
    bearInterval: 15,
  },
];

const ITEM_META: Record<ItemKind, { label: string; price: number; emoji: string }> = {
  egg: { label: 'Œuf', price: 15, emoji: '🥚' },
  powder: { label: 'Poudre', price: 45, emoji: '🧂' },
  cake: { label: 'Gâteau', price: 110, emoji: '🎂' },
  wool: { label: 'Laine', price: 50, emoji: '🧶' },
  cloth: { label: 'Tissu', price: 130, emoji: '🧣' },
  milk: { label: 'Lait', price: 90, emoji: '🥛' },
  cheese: { label: 'Fromage', price: 220, emoji: '🧀' },
  bear: { label: 'Ours', price: 180, emoji: '🐻' },
};

const ANIMAL_COST: Record<AnimalKind, { cost: number; emoji: string; label: string }> = {
  chicken: { cost: 100, emoji: '🐔', label: 'Poule' },
  sheep: { cost: 250, emoji: '🐑', label: 'Mouton' },
  cow: { cost: 500, emoji: '🐄', label: 'Vache' },
  cat: { cost: 200, emoji: '🐱', label: 'Chat' },
  dog: { cost: 300, emoji: '🐶', label: 'Chien' },
};

const W = 800;
const H = 450;
const PASTURE = { x: 170, y: 86, w: 460, h: 270 };
const WELL_POS = { x: 400, y: 42, r: 30 };
const TRUCK_POS = { x: 695, y: 396, w: 86, h: 46 };
const WAREHOUSE_POS = { x: 75, y: 396, w: 92, h: 46 };

export default function FarmFrenzyArena({
  mode,
  onModeChange,
  highScore,
  isAuthenticated,
  onLoginClick,
  onRunFinished,
}: FarmFrenzyArenaProps) {
  const farmModes = GAME_MODES.filter((m) => m.game === 'farm');
  const activeMode = mode.startsWith('farm_') ? mode : 'farm_classic';
  const isRush = activeMode === 'farm_rush';

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [hudMoney, setHudMoney] = useState(150);
  const [hudLevel, setHudLevel] = useState(1);
  const [hudScore, setHudScore] = useState(0);
  const [hudTime, setHudTime] = useState(0);
  const [hudWater, setHudWater] = useState(100);
  const [hudWarehouse, setHudWarehouse] = useState<Partial<Record<ItemKind, number>>>({});
  const [truckBusy, setTruckBusy] = useState(false);
  const [goalText, setGoalText] = useState('');
  const [summary, setSummary] = useState<{
    score: number;
    level: number;
    money: number;
    hits: number;
    submitResult: SubmitScoreResponse | null;
    submitting: boolean;
  } | null>(null);

  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const highScoreRef = useRef<number>(highScore);
  highScoreRef.current = highScore;
  const isRushRef = useRef<boolean>(isRush);
  isRushRef.current = isRush;

  const gameRef = useRef({
    levelIdx: 0,
    money: 150,
    score: 0,
    water: 100,
    timeElapsed: 0,
    rushTimeLeft: 180,
    hits: 0,
    seq: 1,
    animals: [] as Animal[],
    grass: [] as GrassPatch[],
    items: [] as DroppedItem[],
    bears: [] as Bear[],
    bearTimer: 22,
    warehouse: {} as Partial<Record<ItemKind, number>>,
    warehouseMax: 16,
    producedTotals: {} as Partial<Record<ItemKind, number>>,
    truckTimer: 0,
    truckLoadValue: 0,
    buildings: [] as Building[],
    popups: [] as Popup[],
    startTimeMs: 0,
    activeMode: activeMode as GameMode,
  });

  const initBuildings = (keepBuilt = false): Building[] => {
    const prev = gameRef.current.buildings;
    const isBuilt = (id: Building['id']) =>
      keepBuilt ? Boolean(prev.find((b) => b.id === id)?.built) : false;
    return [
      {
        id: 'eggery',
        label: 'Poudrerie',
        x: 24,
        y: 110,
        w: 115,
        h: 72,
        input: 'egg',
        output: 'powder',
        cost: 150,
        built: isBuilt('eggery'),
        progress: 0,
        processing: false,
      },
      {
        id: 'bakery',
        label: 'Boulangerie',
        x: 24,
        y: 220,
        w: 115,
        h: 72,
        input: 'powder',
        output: 'cake',
        cost: 280,
        built: isBuilt('bakery'),
        progress: 0,
        processing: false,
      },
      {
        id: 'spinnery',
        label: 'Filature',
        x: 660,
        y: 110,
        w: 115,
        h: 72,
        input: 'wool',
        output: 'cloth',
        cost: 300,
        built: isBuilt('spinnery'),
        progress: 0,
        processing: false,
      },
      {
        id: 'dairy',
        label: 'Fromagerie',
        x: 660,
        y: 220,
        w: 115,
        h: 72,
        input: 'milk',
        output: 'cheese',
        cost: 420,
        built: isBuilt('dairy'),
        progress: 0,
        processing: false,
      },
    ];
  };

  const syncHud = useCallback(() => {
    const g = gameRef.current;
    setHudMoney(g.money);
    setHudLevel(g.levelIdx + 1);
    setHudScore(Math.floor(g.score));
    setHudWater(Math.round(g.water));
    setHudWarehouse({ ...g.warehouse });
    setTruckBusy(g.truckTimer > 0);
    setHudTime(isRushRef.current ? Math.ceil(g.rushTimeLeft) : Math.floor(g.timeElapsed));

    if (isRushRef.current) {
      setGoalText('Rush 3m : gagne un maximum d’argent & produits !');
    } else {
      const lvl = LEVELS[g.levelIdx % LEVELS.length];
      const parts: string[] = [];
      if (lvl.items) {
        for (const [k, need] of Object.entries(lvl.items)) {
          const have = g.producedTotals[k as ItemKind] ?? 0;
          parts.push(`${ITEM_META[k as ItemKind].emoji} ${Math.min(have, need!)}/${need}`);
        }
      }
      if (lvl.animals) {
        for (const [k, need] of Object.entries(lvl.animals)) {
          const have = g.animals.filter((a) => a.kind === k).length;
          parts.push(`${ANIMAL_COST[k as AnimalKind].emoji} ${Math.min(have, need!)}/${need}`);
        }
      }
      if (lvl.targetMoney) {
        parts.push(`💰 $${Math.min(g.money, lvl.targetMoney)}/$${lvl.targetMoney}`);
      }
      setGoalText(parts.join('  •  '));
    }
  }, []);

  const setupLevel = useCallback(
    (idx: number) => {
      const g = gameRef.current;
      const lvl = LEVELS[idx % LEVELS.length];
      g.levelIdx = idx;
      g.money = isRushRef.current ? 500 : lvl.startMoney;
      g.water = 100;
      g.animals = [
        {
          id: g.seq++,
          kind: 'chicken',
          x: 360,
          y: 200,
          vx: 38,
          vy: 24,
          hunger: 85,
          prodTimer: 4,
        },
      ];
      g.grass = [
        { id: g.seq++, x: 350, y: 200, amount: 100 },
        { id: g.seq++, x: 420, y: 220, amount: 100 },
      ];
      g.items = [];
      g.bears = [];
      g.bearTimer = lvl.bearInterval;
      g.warehouse = {};
      g.producedTotals = {};
      g.truckTimer = 0;
      g.truckLoadValue = 0;
      g.buildings = initBuildings(false);
      g.popups = [];
      syncHud();
    },
    [syncHud],
  );

  const finishGame = useCallback(async () => {
    const g = gameRef.current;
    setPhase('ended');
    phaseRef.current = 'ended';
    const finalScore = Math.floor(g.score + g.money);
    const durationMs = Math.max(1000, Math.round(performance.now() - g.startTimeMs));

    setSummary({
      score: finalScore,
      level: g.levelIdx + 1,
      money: g.money,
      hits: g.hits,
      submitResult: null,
      submitting: isAuthenticated,
    });

    if (isAuthenticated && finalScore > 0) {
      try {
        const res = await onRunFinished({
          mode: g.activeMode,
          score: finalScore,
          hits: Math.max(1, g.hits),
          misses: 0,
          max_combo: g.levelIdx + 1,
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
    g.score = 0;
    g.hits = 0;
    g.timeElapsed = 0;
    g.rushTimeLeft = 180;
    g.startTimeMs = performance.now();
    g.activeMode = activeMode;
    setupLevel(0);
    setSummary(null);
    setPhase('playing');
    phaseRef.current = 'playing';
    sound.farmPop();
  }, [activeMode, setupLevel]);

  // Toggle Landscape Fullscreen Mode (Phone & Tablet!)
  const toggleLandscapeFullscreen = async () => {
    const el = stageWrapRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement && !isFullscreen) {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
        } else if ((el as unknown as { webkitRequestFullscreen?: () => Promise<void> }).webkitRequestFullscreen) {
          await (el as unknown as { webkitRequestFullscreen: () => Promise<void> }).webkitRequestFullscreen();
        }
        try {
          const orient = screen.orientation as unknown as { lock?: (o: string) => Promise<void> };
          await orient?.lock?.('landscape');
        } catch {
          // Orientation lock not supported on all browsers; CSS fullscreen still applies
        }
        setIsFullscreen(true);
      } else {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        }
        try {
          const orient = screen.orientation as unknown as { unlock?: () => void };
          orient?.unlock?.();
        } catch {
          // ignore
        }
        setIsFullscreen(false);
      }
    } catch {
      setIsFullscreen((v) => !v);
    }
  };

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) setIsFullscreen(false);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const buyAnimal = (kind: AnimalKind) => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    const cfg = ANIMAL_COST[kind];
    if (g.money < cfg.cost) return;
    g.money -= cfg.cost;
    g.hits += 1;
    g.animals.push({
      id: g.seq++,
      kind,
      x: PASTURE.x + 60 + Math.random() * (PASTURE.w - 120),
      y: PASTURE.y + 50 + Math.random() * (PASTURE.h - 100),
      vx: (Math.random() > 0.5 ? 1 : -1) * (35 + Math.random() * 25),
      vy: (Math.random() > 0.5 ? 1 : -1) * (25 + Math.random() * 20),
      hunger: 90,
      prodTimer: kind === 'chicken' ? 4.5 : kind === 'sheep' ? 6.5 : 8.5,
    });
    sound.farmPop();
    syncHud();
  };

  const sendTruck = () => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    if (g.truckTimer > 0) return;
    let totalValue = 0;
    let count = 0;
    for (const [k, qty] of Object.entries(g.warehouse)) {
      if (!qty || qty <= 0) continue;
      totalValue += qty * ITEM_META[k as ItemKind].price;
      count += qty;
    }
    if (count === 0) return;
    g.warehouse = {};
    g.truckLoadValue = totalValue;
    g.truckTimer = 5.5;
    g.hits += 1;
    sound.farmPop();
    syncHud();
  };

  // Main 60fps Farm Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();
    let hudTick = 0;

    const warehouseCount = () => {
      const g = gameRef.current;
      return Object.values(g.warehouse).reduce((sum, v) => sum + (v ?? 0), 0);
    };

    const storeItem = (kind: ItemKind, x: number, y: number): boolean => {
      const g = gameRef.current;
      if (warehouseCount() >= g.warehouseMax) {
        g.popups.push({ x, y, text: 'Entrepôt plein !', color: '#ef4444', life: 0.9 });
        return false;
      }
      g.warehouse[kind] = (g.warehouse[kind] ?? 0) + 1;
      g.producedTotals[kind] = (g.producedTotals[kind] ?? 0) + 1;
      g.score += ITEM_META[kind].price * 2;
      g.hits += 1;
      g.popups.push({ x, y, text: `+1 ${ITEM_META[kind].emoji}`, color: '#4ade80', life: 0.8 });
      sound.farmPop();
      return true;
    };

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const g = gameRef.current;
      const currentPhase = phaseRef.current;

      if (currentPhase === 'playing') {
        g.timeElapsed += dt;
        if (isRushRef.current) {
          g.rushTimeLeft -= dt;
          if (g.rushTimeLeft <= 0) {
            finishGame();
          }
        }

        // Truck return
        if (g.truckTimer > 0) {
          g.truckTimer -= dt;
          if (g.truckTimer <= 0) {
            g.truckTimer = 0;
            g.money += g.truckLoadValue;
            g.score += g.truckLoadValue;
            g.popups.push({
              x: TRUCK_POS.x,
              y: TRUCK_POS.y - 25,
              text: `+$${g.truckLoadValue}`,
              color: '#facc15',
              life: 1.2,
            });
            g.truckLoadValue = 0;
            sound.marioCoin();
          }
        }

        // Buildings processing
        for (const b of g.buildings) {
          if (!b.built) continue;
          if (b.processing) {
            b.progress += dt * 0.28;
            if (b.progress >= 1) {
              b.processing = false;
              b.progress = 0;
              g.items.push({
                id: g.seq++,
                kind: b.output,
                x: b.x + b.w / 2 + (Math.random() - 0.5) * 30,
                y: b.y + b.h + 14,
                life: 25,
              });
              sound.farmPop();
            }
          }
        }

        // Animals AI
        const nextAnimals: Animal[] = [];
        for (const a of g.animals) {
          a.x += a.vx * dt;
          a.y += a.vy * dt;
          if (a.x < PASTURE.x + 20) {
            a.x = PASTURE.x + 20;
            a.vx = Math.abs(a.vx);
          } else if (a.x > PASTURE.x + PASTURE.w - 20) {
            a.x = PASTURE.x + PASTURE.w - 20;
            a.vx = -Math.abs(a.vx);
          }
          if (a.y < PASTURE.y + 20) {
            a.y = PASTURE.y + 20;
            a.vy = Math.abs(a.vy);
          } else if (a.y > PASTURE.y + PASTURE.h - 20) {
            a.y = PASTURE.y + PASTURE.h - 20;
            a.vy = -Math.abs(a.vy);
          }

          if (a.kind === 'cat') {
            // Cat auto-collects dropped items!
            let nearest: DroppedItem | null = null;
            let minD = 9999;
            for (const it of g.items) {
              const d = Math.hypot(it.x - a.x, it.y - a.y);
              if (d < minD) {
                minD = d;
                nearest = it;
              }
            }
            if (nearest) {
              const ang = Math.atan2(nearest.y - a.y, nearest.x - a.x);
              a.vx = Math.cos(ang) * 95;
              a.vy = Math.sin(ang) * 95;
              if (minD < 22 && storeItem(nearest.kind, nearest.x, nearest.y)) {
                g.items = g.items.filter((i) => i.id !== nearest!.id);
              }
            }
            nextAnimals.push(a);
            continue;
          }

          if (a.kind === 'dog') {
            // Dog chases bears!
            const bear = g.bears.find((b) => !b.caged);
            if (bear) {
              const ang = Math.atan2(bear.y - a.y, bear.x - a.x);
              a.vx = Math.cos(ang) * 115;
              a.vy = Math.sin(ang) * 115;
              if (Math.hypot(bear.x - a.x, bear.y - a.y) < 28) {
                bear.hp -= dt * 2.2;
                if (bear.hp <= 0) {
                  bear.caged = true;
                  sound.farmPop();
                }
              }
            }
            nextAnimals.push(a);
            continue;
          }

          // Livestock (chicken / sheep / cow)
          a.hunger -= dt * 4.5;
          if (a.hunger < 65) {
            // Seek nearest grass
            let bestG: GrassPatch | null = null;
            let bestD = 9999;
            for (const gr of g.grass) {
              if (gr.amount <= 0) continue;
              const d = Math.hypot(gr.x - a.x, gr.y - a.y);
              if (d < bestD) {
                bestD = d;
                bestG = gr;
              }
            }
            if (bestG) {
              const ang = Math.atan2(bestG.y - a.y, bestG.x - a.x);
              a.vx = Math.cos(ang) * 58;
              a.vy = Math.sin(ang) * 58;
              if (bestD < 20) {
                bestG.amount -= dt * 45;
                a.hunger = Math.min(100, a.hunger + dt * 65);
              }
            }
          }

          if (a.hunger > 0) {
            a.prodTimer -= dt;
            if (a.prodTimer <= 0) {
              const prod: ItemKind =
                a.kind === 'chicken' ? 'egg' : a.kind === 'sheep' ? 'wool' : 'milk';
              a.prodTimer = a.kind === 'chicken' ? 5.2 : a.kind === 'sheep' ? 7.2 : 9.0;
              g.items.push({
                id: g.seq++,
                kind: prod,
                x: a.x,
                y: a.y + 10,
                life: 20,
              });
            }
            nextAnimals.push(a);
          } else {
            g.popups.push({ x: a.x, y: a.y, text: 'Faim !', color: '#fb7185', life: 1.0 });
          }
        }
        g.animals = nextAnimals;
        g.grass = g.grass.filter((gr) => gr.amount > 0);
        g.items = g.items.filter((it) => {
          it.life -= dt;
          return it.life > 0;
        });

        // Wild Bears!
        g.bearTimer -= dt;
        if (g.bearTimer <= 0) {
          const lvl = LEVELS[g.levelIdx % LEVELS.length];
          g.bearTimer = isRushRef.current ? 16 : lvl.bearInterval;
          g.bears.push({
            id: g.seq++,
            x: PASTURE.x + 60 + Math.random() * (PASTURE.w - 120),
            y: PASTURE.y + 40 + Math.random() * (PASTURE.h - 80),
            vx: (Math.random() > 0.5 ? 1 : -1) * 52,
            vy: (Math.random() > 0.5 ? 1 : -1) * 42,
            hp: 3,
            caged: false,
            life: 20,
          });
          sound.farmBear();
        }

        const nextBears: Bear[] = [];
        for (const b of g.bears) {
          b.life -= dt;
          if (b.life <= 0) continue;
          if (!b.caged) {
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            if (b.x < PASTURE.x + 20 || b.x > PASTURE.x + PASTURE.w - 20) b.vx *= -1;
            if (b.y < PASTURE.y + 20 || b.y > PASTURE.y + PASTURE.h - 20) b.vy *= -1;
            // Knock away livestock
            for (let i = g.animals.length - 1; i >= 0; i--) {
              const an = g.animals[i];
              if (an.kind === 'dog' || an.kind === 'cat') continue;
              if (Math.hypot(an.x - b.x, an.y - b.y) < 26) {
                g.animals.splice(i, 1);
                sound.farmBear();
                g.popups.push({ x: an.x, y: an.y, text: '💥 Ours !', color: '#ef4444', life: 1.0 });
              }
            }
          }
          nextBears.push(b);
        }
        g.bears = nextBears;

        // Check level goal in Campagne mode
        if (!isRushRef.current) {
          const lvl = LEVELS[g.levelIdx % LEVELS.length];
          let met = true;
          if (lvl.targetMoney && g.money < lvl.targetMoney) met = false;
          if (lvl.items) {
            for (const [k, need] of Object.entries(lvl.items)) {
              if ((g.producedTotals[k as ItemKind] ?? 0) < (need ?? 0)) met = false;
            }
          }
          if (lvl.animals) {
            for (const [k, need] of Object.entries(lvl.animals)) {
              if (g.animals.filter((a) => a.kind === k).length < (need ?? 0)) met = false;
            }
          }
          if (met) {
            sound.fanfare();
            g.score += 500 + g.money;
            if (g.levelIdx + 1 >= LEVELS.length) {
              finishGame();
            } else {
              setupLevel(g.levelIdx + 1);
            }
          }
        }

        hudTick += dt;
        if (hudTick >= 0.25) {
          hudTick = 0;
          syncHud();
        }
      }

      // Popups
      g.popups = g.popups.filter((pop) => {
        pop.y -= 28 * dt;
        pop.life -= dt;
        return pop.life > 0;
      });

      // === RENDER ILLUSTRATED FARM ===
      const meadowGrad = ctx.createLinearGradient(0, 0, 0, H);
      meadowGrad.addColorStop(0, '#65a30d');
      meadowGrad.addColorStop(1, '#3f6212');
      ctx.fillStyle = meadowGrad;
      ctx.fillRect(0, 0, W, H);

      // Dirt road at bottom
      ctx.fillStyle = '#92400e';
      ctx.fillRect(0, H - 72, W, 72);
      ctx.fillStyle = '#d97706';
      ctx.fillRect(0, H - 72, W, 5);

      // Lush Pasture with Wooden Fence Posts
      ctx.fillStyle = '#84cc16';
      ctx.fillRect(PASTURE.x, PASTURE.y, PASTURE.w, PASTURE.h);
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 6;
      ctx.strokeRect(PASTURE.x, PASTURE.y, PASTURE.w, PASTURE.h);
      ctx.fillStyle = '#92400e';
      for (let fx = PASTURE.x; fx <= PASTURE.x + PASTURE.w; fx += 46) {
        ctx.fillRect(fx - 4, PASTURE.y - 6, 8, 12);
        ctx.fillRect(fx - 4, PASTURE.y + PASTURE.h - 6, 8, 12);
      }

      // Grass patches
      for (const gr of g.grass) {
        const sz = 11 + (gr.amount / 100) * 14;
        ctx.fillStyle = '#16a34a';
        ctx.beginPath();
        ctx.ellipse(gr.x, gr.y, sz, sz * 0.65, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#4ade80';
        ctx.fillRect(gr.x - 5, gr.y - 7, 3, 7);
        ctx.fillRect(gr.x, gr.y - 9, 3, 9);
        ctx.fillRect(gr.x + 5, gr.y - 6, 3, 6);
      }

      // Stone Well with Wooden Roof (Top-center)
      ctx.fillStyle = '#64748b';
      ctx.beginPath();
      ctx.ellipse(WELL_POS.x, WELL_POS.y + 8, 30, 18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0284c7';
      ctx.beginPath();
      ctx.ellipse(WELL_POS.x, WELL_POS.y + 6, 22, 12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#78350f';
      ctx.fillRect(WELL_POS.x - 22, WELL_POS.y - 22, 5, 28);
      ctx.fillRect(WELL_POS.x + 17, WELL_POS.y - 22, 5, 28);
      ctx.fillStyle = '#b91c1c';
      ctx.beginPath();
      ctx.moveTo(WELL_POS.x - 28, WELL_POS.y - 18);
      ctx.lineTo(WELL_POS.x, WELL_POS.y - 36);
      ctx.lineTo(WELL_POS.x + 28, WELL_POS.y - 18);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(WELL_POS.x - 28, WELL_POS.y + 28, 56, 7);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(WELL_POS.x - 28, WELL_POS.y + 28, (56 * g.water) / 100, 7);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Puits $19', WELL_POS.x, WELL_POS.y - 39);

      // Production Buildings with Pitched Roofs & Smoke
      for (const b of g.buildings) {
        ctx.fillStyle = b.built ? '#d97706' : 'rgba(15, 23, 42, 0.55)';
        ctx.fillRect(b.x, b.y + 14, b.w, b.h - 14);
        ctx.fillStyle = b.built ? '#b91c1c' : '#475569';
        ctx.beginPath();
        ctx.moveTo(b.x - 6, b.y + 16);
        ctx.lineTo(b.x + b.w / 2, b.y - 6);
        ctx.lineTo(b.x + b.w + 6, b.y + 16);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = b.built ? '#fef08a' : '#64748b';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(b.x, b.y + 14, b.w, b.h - 14);

        if (b.built && b.processing) {
          const puffY = b.y - 14 - ((now * 0.03) % 16);
          ctx.fillStyle = 'rgba(255,255,255,0.65)';
          ctx.beginPath();
          ctx.arc(b.x + b.w - 18, puffY, 7, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(b.label, b.x + b.w / 2, b.y + 32);
        if (!b.built) {
          ctx.fillStyle = '#facc15';
          ctx.fillText(`Bâtir $${b.cost}`, b.x + b.w / 2, b.y + 54);
        } else {
          ctx.fillStyle = '#fef08a';
          ctx.font = '11px sans-serif';
          ctx.fillText(
            `${ITEM_META[b.input].label} → ${ITEM_META[b.output].label}`,
            b.x + b.w / 2,
            b.y + 50,
          );
          if (b.processing) {
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(b.x + 12, b.y + 58, b.w - 24, 8);
            ctx.fillStyle = '#4ade80';
            ctx.fillRect(b.x + 12, b.y + 58, (b.w - 24) * b.progress, 8);
          }
        }
      }

      // Red Barn Warehouse (Bottom-left)
      const wx = WAREHOUSE_POS.x - 46;
      const wy = WAREHOUSE_POS.y - 24;
      ctx.fillStyle = '#b91c1c';
      ctx.fillRect(wx, wy + 8, WAREHOUSE_POS.w, WAREHOUSE_POS.h - 8);
      ctx.fillStyle = '#7f1d1d';
      ctx.beginPath();
      ctx.moveTo(wx - 6, wy + 10);
      ctx.lineTo(WAREHOUSE_POS.x, wy - 10);
      ctx.lineTo(wx + WAREHOUSE_POS.w + 6, wy + 10);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(WAREHOUSE_POS.x - 16, wy + 18, 32, 26);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`Grange ${warehouseCount()}/${g.warehouseMax}`, WAREHOUSE_POS.x, wy - 14);

      // Detailed Delivery Truck (Bottom-right)
      const tx = g.truckTimer > 0 ? TRUCK_POS.x + 130 : TRUCK_POS.x;
      ctx.fillStyle = '#eab308';
      ctx.fillRect(tx - 44, TRUCK_POS.y - 24, 58, 40);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(tx + 14, TRUCK_POS.y - 12, 28, 28);
      ctx.fillStyle = '#bae6fd';
      ctx.fillRect(tx + 22, TRUCK_POS.y - 8, 16, 12);
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(tx - 24, TRUCK_POS.y + 18, 8, 0, Math.PI * 2);
      ctx.arc(tx + 26, TRUCK_POS.y + 18, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText(g.truckTimer > 0 ? 'En route' : 'VENDRE', tx - 15, TRUCK_POS.y + 1);

      // Illustrated Dropped Items
      for (const it of g.items) {
        if (it.kind === 'egg') {
          ctx.fillStyle = '#fef3c7';
          ctx.beginPath();
          ctx.ellipse(it.x, it.y, 7, 9, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        } else if (it.kind === 'powder' || it.kind === 'cloth') {
          ctx.fillStyle = it.kind === 'powder' ? '#fde68a' : '#f472b6';
          ctx.fillRect(it.x - 9, it.y - 8, 18, 16);
          ctx.strokeStyle = '#78350f';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(it.x - 9, it.y - 8, 18, 16);
        } else if (it.kind === 'cake') {
          ctx.fillStyle = '#92400e';
          ctx.fillRect(it.x - 10, it.y - 4, 20, 11);
          ctx.fillStyle = '#fbcfe8';
          ctx.fillRect(it.x - 10, it.y - 8, 20, 6);
          ctx.fillStyle = '#ef4444';
          ctx.beginPath();
          ctx.arc(it.x, it.y - 10, 3, 0, Math.PI * 2);
          ctx.fill();
        } else if (it.kind === 'wool') {
          ctx.fillStyle = '#f8fafc';
          ctx.beginPath();
          ctx.arc(it.x - 4, it.y, 6, 0, Math.PI * 2);
          ctx.arc(it.x + 4, it.y, 6, 0, Math.PI * 2);
          ctx.arc(it.x, it.y - 4, 6, 0, Math.PI * 2);
          ctx.fill();
        } else if (it.kind === 'milk') {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(it.x - 6, it.y - 10, 12, 18);
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(it.x - 6, it.y - 2, 12, 6);
        } else if (it.kind === 'cheese') {
          ctx.fillStyle = '#facc15';
          ctx.beginPath();
          ctx.moveTo(it.x - 10, it.y + 7);
          ctx.lineTo(it.x + 10, it.y + 7);
          ctx.lineTo(it.x + 6, it.y - 8);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Illustrated Animals
      for (const a of g.animals) {
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.beginPath();
        ctx.ellipse(a.x, a.y + 12, 13, 5, 0, 0, Math.PI * 2);
        ctx.fill();

        if (a.kind === 'chicken') {
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.ellipse(a.x, a.y + 2, 11, 9, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(a.x + (a.vx >= 0 ? 7 : -7), a.y - 6, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(a.x + (a.vx >= 0 ? 5 : -9), a.y - 14, 5, 4);
          ctx.fillStyle = '#f97316';
          ctx.fillRect(a.x + (a.vx >= 0 ? 12 : -16), a.y - 7, 4, 3);
        } else if (a.kind === 'sheep') {
          ctx.fillStyle = '#f8fafc';
          ctx.beginPath();
          ctx.arc(a.x - 6, a.y, 9, 0, Math.PI * 2);
          ctx.arc(a.x + 6, a.y, 9, 0, Math.PI * 2);
          ctx.arc(a.x, a.y - 6, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#334155';
          ctx.beginPath();
          ctx.arc(a.x + (a.vx >= 0 ? 11 : -11), a.y - 2, 6, 0, Math.PI * 2);
          ctx.fill();
        } else if (a.kind === 'cow') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(a.x - 16, a.y - 8, 30, 18);
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(a.x - 10, a.y - 6, 8, 8);
          ctx.fillRect(a.x + 2, a.y, 7, 7);
          ctx.fillStyle = '#fecdd3';
          ctx.fillRect(a.x + (a.vx >= 0 ? 12 : -22), a.y - 6, 10, 11);
        } else if (a.kind === 'cat') {
          ctx.fillStyle = '#fb923c';
          ctx.beginPath();
          ctx.arc(a.x, a.y + 2, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(a.x, a.y - 7, 7, 0, Math.PI * 2);
          ctx.fill();
        } else if (a.kind === 'dog') {
          ctx.fillStyle = '#92400e';
          ctx.fillRect(a.x - 12, a.y - 4, 24, 14);
          ctx.beginPath();
          ctx.arc(a.x + (a.vx >= 0 ? 10 : -10), a.y - 6, 7, 0, Math.PI * 2);
          ctx.fill();
        }

        if (a.kind !== 'cat' && a.kind !== 'dog' && a.hunger < 50) {
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(a.x - 14, a.y - 22, 28 * (a.hunger / 100), 4);
        }
      }

      // Illustrated Wild Bears + Wooden Cage
      for (const b of g.bears) {
        ctx.fillStyle = '#78350f';
        ctx.beginPath();
        ctx.ellipse(b.x, b.y + 2, 16, 14, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(b.x - 10, b.y - 12, 5, 0, Math.PI * 2);
        ctx.arc(b.x + 10, b.y - 12, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#d97706';
        ctx.beginPath();
        ctx.arc(b.x, b.y + 3, 6, 0, Math.PI * 2);
        ctx.fill();
        if (b.caged) {
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 3;
          ctx.strokeRect(b.x - 20, b.y - 20, 40, 40);
          ctx.beginPath();
          ctx.moveTo(b.x - 8, b.y - 20);
          ctx.lineTo(b.x - 8, b.y + 20);
          ctx.moveTo(b.x + 8, b.y - 20);
          ctx.lineTo(b.x + 8, b.y + 20);
          ctx.stroke();
          ctx.font = 'bold 11px sans-serif';
          ctx.fillStyle = '#facc15';
          ctx.fillText('CAPTURÉ', b.x, b.y - 24);
        } else {
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(b.x - 15, b.y - 24, 30 * (b.hp / 3), 5);
        }
      }

      // Popups
      ctx.font = 'bold 14px "JetBrains Mono", monospace';
      for (const pop of g.popups) {
        ctx.globalAlpha = Math.min(1, pop.life * 1.4);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
      }
      ctx.globalAlpha = 1;

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [finishGame, setupLevel, syncHud]);

  // Canvas Click / Tap interaction
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phaseRef.current !== 'playing') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    const y = ((e.clientY - rect.top) / rect.height) * H;
    const g = gameRef.current;

    // 1. Tap Bear (trap or collect caged bear)
    for (let i = g.bears.length - 1; i >= 0; i--) {
      const b = g.bears[i];
      if (Math.hypot(b.x - x, b.y - y) < 34) {
        if (b.caged) {
          const cnt = Object.values(g.warehouse).reduce((s, v) => s + (v ?? 0), 0);
          if (cnt < g.warehouseMax) {
            g.warehouse.bear = (g.warehouse.bear ?? 0) + 1;
            g.score += 180;
            g.hits += 1;
            g.bears.splice(i, 1);
            sound.farmPop();
            syncHud();
          }
        } else {
          b.hp -= 1;
          sound.farmBear();
          if (b.hp <= 0) {
            b.caged = true;
            g.popups.push({ x: b.x, y: b.y - 20, text: 'En cage !', color: '#facc15', life: 0.9 });
          }
        }
        return;
      }
    }

    // 2. Tap Dropped Item to collect into Warehouse
    for (let i = g.items.length - 1; i >= 0; i--) {
      const it = g.items[i];
      if (Math.hypot(it.x - x, it.y - y) < 28) {
        const cnt = Object.values(g.warehouse).reduce((s, v) => s + (v ?? 0), 0);
        if (cnt < g.warehouseMax) {
          g.warehouse[it.kind] = (g.warehouse[it.kind] ?? 0) + 1;
          g.producedTotals[it.kind] = (g.producedTotals[it.kind] ?? 0) + 1;
          g.score += ITEM_META[it.kind].price * 2;
          g.hits += 1;
          g.popups.push({ x: it.x, y: it.y, text: `+1 ${ITEM_META[it.kind].emoji}`, color: '#4ade80', life: 0.8 });
          g.items.splice(i, 1);
          sound.farmPop();
          syncHud();
        }
        return;
      }
    }

    // 3. Tap Well to refill water ($19)
    if (Math.hypot(WELL_POS.x - x, WELL_POS.y - y) < 42) {
      if (g.water < 100 && g.money >= 19) {
        g.money -= 19;
        g.water = 100;
        sound.farmWater();
        syncHud();
      }
      return;
    }

    // 4. Tap Delivery Truck
    if (
      x >= TRUCK_POS.x - 50 &&
      x <= TRUCK_POS.x + 50 &&
      y >= TRUCK_POS.y - 30 &&
      y <= TRUCK_POS.y + 30
    ) {
      sendTruck();
      return;
    }

    // 5. Tap Production Buildings
    for (const b of g.buildings) {
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        if (!b.built) {
          if (g.money >= b.cost) {
            g.money -= b.cost;
            b.built = true;
            g.hits += 1;
            sound.farmPop();
            syncHud();
          }
        } else if (!b.processing && (g.warehouse[b.input] ?? 0) > 0) {
          g.warehouse[b.input] = (g.warehouse[b.input] ?? 1) - 1;
          b.processing = true;
          b.progress = 0;
          g.hits += 1;
          sound.farmPop();
          syncHud();
        }
        return;
      }
    }

    // 6. Tap Pasture to water & grow grass!
    if (
      x >= PASTURE.x + 10 &&
      x <= PASTURE.x + PASTURE.w - 10 &&
      y >= PASTURE.y + 10 &&
      y <= PASTURE.y + PASTURE.h - 10
    ) {
      if (g.water >= 12) {
        g.water -= 12;
        g.grass.push({ id: g.seq++, x, y, amount: 100 });
        sound.farmWater();
        syncHud();
      } else {
        g.popups.push({ x, y, text: 'Plus d’eau !', color: '#38bdf8', life: 0.8 });
      }
    }
  };

  return (
    <section className="arena-section">
      {/* Mode bar */}
      <div className="mode-bar">
        {farmModes.map((m) => (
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

        <button
          type="button"
          className="mode-pill"
          style={{ marginLeft: 'auto' }}
          onClick={toggleLandscapeFullscreen}
        >
          <Maximize2 size={14} />
          <span className="mode-pill-title">Plein écran horizontal</span>
        </button>
      </div>

      {/* Live HUD */}
      <div className="hud-bar">
        <div className="hud-item">
          <span className="hud-label">Argent</span>
          <strong className="hud-val mono text-gold">${hudMoney}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Niveau</span>
          <strong className="hud-val mono text-cyan">#{hudLevel}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Eau</span>
          <strong className="hud-val mono">{hudWater}%</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Score</span>
          <strong className="hud-val mono">{hudScore.toLocaleString('fr-FR')}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">{isRush ? 'Reste' : 'Temps'}</span>
          <strong className="hud-val mono">{hudTime}s</strong>
        </div>
      </div>

      {/* Fullscreen-capable Landscape Container */}
      <div
        ref={stageWrapRef}
        className={`farm-stage-shell ${isFullscreen ? 'farm-fullscreen-active' : ''}`}
      >
        {/* Top Farm Shop & Goals Bar */}
        <div className="farm-toolbar">
          <div className="farm-buy-row">
            {(Object.keys(ANIMAL_COST) as AnimalKind[]).map((k) => (
              <button
                key={k}
                type="button"
                className="farm-buy-btn"
                disabled={phase !== 'playing' || hudMoney < ANIMAL_COST[k].cost}
                onClick={() => buyAnimal(k)}
              >
                <span>{ANIMAL_COST[k].emoji}</span>
                <small>${ANIMAL_COST[k].cost}</small>
              </button>
            ))}
          </div>

          <div className="farm-goal-pill">{goalText || 'Objectifs de la ferme'}</div>

          <div className="farm-fs-actions">
            {(phase === 'playing' || phase === 'paused') && (
              <button
                type="button"
                className="farm-buy-btn"
                onClick={() => setPhase((p) => (p === 'playing' ? 'paused' : 'playing'))}
              >
                {phase === 'paused' ? <Play size={14} /> : <Pause size={14} />}
              </button>
            )}
            <button
              type="button"
              className="farm-buy-btn"
              onClick={toggleLandscapeFullscreen}
              title={isFullscreen ? 'Quitter plein écran' : 'Plein écran horizontal'}
            >
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          </div>
        </div>

        {/* 16:9 Farm Canvas */}
        <div className="farm-canvas-wrap">
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            className="farm-canvas"
            onPointerDown={handleCanvasPointerDown}
          />

          {phase === 'idle' && (
            <div className="arena-overlay">
              <div className="overlay-card">
                <div className="overlay-badge">
                  <Sparkles size={14} /> GESTION DE FERME · HORIZONTAL
                </div>
                <h2>Farm Frenzy</h2>
                <p>
                  Arrose l’herbe, nourris tes <strong>poules, moutons et vaches</strong>, ramasse
                  les produits, transforme-les dans tes usines et capture les{' '}
                  <strong>ours</strong> !
                </p>
                <div className="overlay-actions">
                  <button type="button" className="btn-primary btn-lg" onClick={startGame}>
                    <Play size={18} /> OUVRIR LA FERME
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={toggleLandscapeFullscreen}
                  >
                    <Maximize2 size={16} /> Plein écran horizontal
                  </button>
                </div>
              </div>
            </div>
          )}

          {phase === 'paused' && (
            <div className="arena-overlay">
              <div className="overlay-card">
                <h2>PAUSE</h2>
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
                  ) : (
                    <>
                      <Crosshair size={14} /> FERME TERMINÉE
                    </>
                  )}
                </div>

                <div className="final-score mono">
                  {summary.score.toLocaleString('fr-FR')}
                  <span>pts</span>
                </div>

                <div className="result-stats">
                  <div>
                    <small>Niveau</small>
                    <strong className="mono">#{summary.level}</strong>
                  </div>
                  <div>
                    <small>Caisse</small>
                    <strong className="mono">${summary.money}</strong>
                  </div>
                  <div>
                    <small>Actions</small>
                    <strong className="mono">{summary.hits}</strong>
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
                    <p>Connecte-toi avec oussamma.tn pour sauvegarder ton score.</p>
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

        {/* Bottom Warehouse & Quick Sell Bar */}
        <div className="farm-bottom-bar">
          <div className="farm-stock">
            {(Object.keys(ITEM_META) as ItemKind[]).map((k) => {
              const qty = hudWarehouse[k] ?? 0;
              if (qty <= 0) return null;
              return (
                <span key={k} className="farm-stock-chip">
                  {ITEM_META[k].emoji} {qty}
                </span>
              );
            })}
            {Object.values(hudWarehouse).every((v) => !v) && (
              <span className="muted" style={{ fontSize: 12 }}>
                Entrepôt vide — clique sur les œufs / produits au sol pour les ramasser !
              </span>
            )}
          </div>
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={
              phase !== 'playing' || truckBusy || Object.values(hudWarehouse).every((v) => !v)
            }
            onClick={sendTruck}
          >
            {truckBusy ? '🚚 En route…' : '🚚 Vendre au marché'}
          </button>
        </div>
      </div>
    </section>
  );
}
