import { useCallback, useEffect, useRef, useState } from 'react';
import { Bomb, Crosshair, Flame, Heart, Play, RotateCcw, Sparkles, Timer, Trophy, Zap } from 'lucide-react';
import { GAME_MODES, type FinishedRun, type GameMode, type SubmitScoreResponse } from '../types';
import { sound } from '../lib/audio';

type TargetKind = 'normal' | 'gold' | 'bomb';

interface Target {
  id: number;
  x: number; // percentage 10..90
  y: number; // percentage 14..86
  size: number; // px
  kind: TargetKind;
  spawnedAt: number;
  lifetimeMs: number;
}

interface FloatingText {
  id: number;
  x: number;
  y: number;
  text: string;
  color: string;
}

interface Ripple {
  id: number;
  x: number;
  y: number;
  color: string;
}

interface GameArenaProps {
  mode: GameMode;
  onModeChange: (mode: GameMode) => void;
  isAuthenticated: boolean;
  onLoginClick: () => void;
  onRunFinished: (run: FinishedRun) => Promise<SubmitScoreResponse | null>;
}

function getMultiplier(combo: number): number {
  if (combo >= 24) return 8;
  if (combo >= 16) return 6;
  if (combo >= 10) return 4;
  if (combo >= 5) return 2;
  return 1;
}

export default function GameArena({
  mode,
  onModeChange,
  isAuthenticated,
  onLoginClick,
  onRunFinished,
}: GameArenaProps) {
  const modeCfg = GAME_MODES.find((m) => m.id === mode) ?? GAME_MODES[0];

  const [phase, setPhase] = useState<'idle' | 'playing' | 'finished'>('idle');
  const [targets, setTargets] = useState<Target[]>([]);
  const [popups, setPopups] = useState<FloatingText[]>([]);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [score, setScore] = useState(0);
  const [hits, setHits] = useState(0);
  const [misses, setMisses] = useState(0);
  const [combo, setCombo] = useState(0);
  const [maxCombo, setMaxCombo] = useState(0);
  const [timeLeftMs, setTimeLeftMs] = useState((modeCfg.durationSec ?? 30) * 1000);
  const [lives, setLives] = useState(modeCfg.lives ?? 3);
  const [shake, setShake] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitResult, setSubmitResult] = useState<SubmitScoreResponse | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => performance.now());

  const idCounter = useRef(1);
  const phaseRef = useRef(phase);
  const startTimeRef = useRef(0);
  const reactionSumRef = useRef(0);
  const reactionCountRef = useRef(0);
  const scoreRef = useRef(0);
  const hitsRef = useRef(0);
  const missesRef = useRef(0);
  const comboRef = useRef(0);
  const maxComboRef = useRef(0);
  const timeLeftRef = useRef(0);
  const livesRef = useRef(3);
  const targetsRef = useRef<Target[]>([]);
  const lastFrameRef = useRef(0);
  const spawnCooldownRef = useRef(0);
  const finishedHandledRef = useRef(false);

  phaseRef.current = phase;
  targetsRef.current = targets;

  const addPopup = useCallback((x: number, y: number, text: string, color: string) => {
    const id = idCounter.current++;
    setPopups((prev) => [...prev.slice(-10), { id, x, y, text, color }]);
    window.setTimeout(() => {
      setPopups((prev) => prev.filter((p) => p.id !== id));
    }, 680);
  }, []);

  const addRipple = useCallback((x: number, y: number, color: string) => {
    const id = idCounter.current++;
    setRipples((prev) => [...prev.slice(-8), { id, x, y, color }]);
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 450);
  }, []);

  const triggerShake = useCallback(() => {
    setShake(true);
    window.setTimeout(() => setShake(false), 240);
  }, []);

  const finishGame = useCallback(async () => {
    if (finishedHandledRef.current) return;
    finishedHandledRef.current = true;
    phaseRef.current = 'finished';
    setPhase('finished');
    setTargets([]);

    const durationMs = Math.max(1, Math.round(performance.now() - startTimeRef.current));
    const avgReaction =
      reactionCountRef.current > 0
        ? Math.round(reactionSumRef.current / reactionCountRef.current)
        : 0;

    const run: FinishedRun = {
      mode,
      score: Math.max(0, scoreRef.current),
      hits: hitsRef.current,
      misses: missesRef.current,
      max_combo: maxComboRef.current,
      avg_reaction_ms: avgReaction,
      duration_ms: durationMs,
    };

    if (!isAuthenticated) {
      sound.fanfare();
      return;
    }

    setSaving(true);
    setSubmitError(null);
    try {
      const res = await onRunFinished(run);
      setSubmitResult(res);
      if (res?.is_new_champion || res?.is_personal_best) {
        sound.fanfare();
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde');
    } finally {
      setSaving(false);
    }
  }, [isAuthenticated, mode, onRunFinished]);

  const spawnTarget = useCallback(
    (now: number, elapsedSec: number) => {
      const maxSimultaneous = mode === 'survival' ? Math.min(5, 2 + Math.floor(elapsedSec / 12)) : mode === 'sprint30' ? 4 : 3;
      if (targetsRef.current.length >= maxSimultaneous) return;

      // Avoid overlap with existing targets
      let x = 50;
      let y = 50;
      for (let tries = 0; tries < 14; tries++) {
        const cx = 10 + Math.random() * 80;
        const cy = 15 + Math.random() * 70;
        const tooClose = targetsRef.current.some(
          (t) => Math.hypot(t.x - cx, t.y - cy) < 16,
        );
        if (!tooClose) {
          x = cx;
          y = cy;
          break;
        }
      }

      const roll = Math.random();
      const bombChance = mode === 'sprint30' ? 0.14 : mode === 'classic60' ? 0.18 : 0.17;
      const goldChance = 0.12;
      const kind: TargetKind =
        roll < goldChance ? 'gold' : roll < goldChance + bombChance ? 'bomb' : 'normal';

      const speedFactor =
        mode === 'survival'
          ? Math.max(0.42, 1 - elapsedSec * 0.011)
          : mode === 'sprint30'
            ? Math.max(0.55, 1 - elapsedSec * 0.01)
            : Math.max(0.6, 1 - elapsedSec * 0.006);

      const baseLife = kind === 'gold' ? 1450 : kind === 'bomb' ? 2100 : 1950;
      const baseSize = kind === 'gold' ? 54 : kind === 'bomb' ? 58 : 66;
      const size = Math.round(Math.max(42, baseSize * (0.78 + speedFactor * 0.22)));

      const target: Target = {
        id: idCounter.current++,
        x,
        y,
        size,
        kind,
        spawnedAt: now,
        lifetimeMs: Math.round(baseLife * speedFactor),
      };
      setTargets((prev) => [...prev, target]);
    },
    [mode],
  );

  const startGame = useCallback(() => {
    const cfg = GAME_MODES.find((m) => m.id === mode) ?? GAME_MODES[0];
    const now = performance.now();
    finishedHandledRef.current = false;
    startTimeRef.current = now;
    lastFrameRef.current = now;
    spawnCooldownRef.current = 0;
    reactionSumRef.current = 0;
    reactionCountRef.current = 0;
    scoreRef.current = 0;
    hitsRef.current = 0;
    missesRef.current = 0;
    comboRef.current = 0;
    maxComboRef.current = 0;
    timeLeftRef.current = (cfg.durationSec ?? 30) * 1000;
    livesRef.current = cfg.lives ?? 3;

    setScore(0);
    setHits(0);
    setMisses(0);
    setCombo(0);
    setMaxCombo(0);
    setTimeLeftMs(timeLeftRef.current);
    setLives(livesRef.current);
    setTargets([]);
    setPopups([]);
    setRipples([]);
    setSubmitResult(null);
    setSubmitError(null);
    setPhase('playing');
    phaseRef.current = 'playing';

    spawnTarget(now, 0);
    spawnTarget(now + 1, 0);
  }, [mode, spawnTarget]);

  // Reset idle state if mode changes
  useEffect(() => {
    if (phase === 'playing') return;
    const cfg = GAME_MODES.find((m) => m.id === mode) ?? GAME_MODES[0];
    setTimeLeftMs((cfg.durationSec ?? 30) * 1000);
    setLives(cfg.lives ?? 3);
    setPhase('idle');
    setTargets([]);
    setSubmitResult(null);
    setSubmitError(null);
  }, [mode]);

  // Main game loop
  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;

    const tick = (now: number) => {
      if (phaseRef.current !== 'playing') return;
      const dt = Math.min(100, now - lastFrameRef.current);
      lastFrameRef.current = now;
      setNowTick(now);

      const elapsedSec = (now - startTimeRef.current) / 1000;

      // Countdown for timed modes
      if (modeCfg.durationSec !== null) {
        timeLeftRef.current = Math.max(0, timeLeftRef.current - dt);
        setTimeLeftMs(timeLeftRef.current);
        if (timeLeftRef.current <= 0) {
          finishGame();
          return;
        }
      }

      // Expire old targets
      const expired = targetsRef.current.filter((t) => now - t.spawnedAt >= t.lifetimeMs);
      if (expired.length > 0) {
        const missedReal = expired.filter((t) => t.kind !== 'bomb');
        setTargets((prev) => prev.filter((t) => now - t.spawnedAt < t.lifetimeMs));
        if (missedReal.length > 0) {
          missesRef.current += missedReal.length;
          setMisses(missesRef.current);
          comboRef.current = 0;
          setCombo(0);
          sound.miss();
          if (mode === 'survival') {
            livesRef.current = Math.max(0, livesRef.current - missedReal.length);
            setLives(livesRef.current);
            triggerShake();
            if (livesRef.current <= 0) {
              finishGame();
              return;
            }
          }
        }
      }

      // Spawn new targets
      spawnCooldownRef.current -= dt;
      if (spawnCooldownRef.current <= 0) {
        spawnTarget(now, elapsedSec);
        const baseInterval =
          mode === 'survival'
            ? Math.max(300, 760 - elapsedSec * 10)
            : mode === 'sprint30'
              ? Math.max(300, 600 - elapsedSec * 8)
              : Math.max(380, 720 - elapsedSec * 5);
        spawnCooldownRef.current = baseInterval * (0.75 + Math.random() * 0.45);
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase, mode, modeCfg.durationSec, spawnTarget, finishGame, triggerShake]);

  const handleTargetPointerDown = (e: React.PointerEvent, target: Target) => {
    e.stopPropagation();
    if (phaseRef.current !== 'playing') return;

    const now = performance.now();
    const reactionMs = Math.max(0, now - target.spawnedAt);
    setTargets((prev) => prev.filter((t) => t.id !== target.id));

    if (target.kind === 'bomb') {
      sound.bomb();
      triggerShake();
      addRipple(target.x, target.y, '#fb7185');
      comboRef.current = 0;
      setCombo(0);
      missesRef.current += 1;
      setMisses(missesRef.current);
      scoreRef.current = Math.max(0, scoreRef.current - 200);
      setScore(scoreRef.current);
      addPopup(target.x, target.y, '-200 💥', '#fb7185');
      if (mode === 'survival') {
        livesRef.current = Math.max(0, livesRef.current - 1);
        setLives(livesRef.current);
        if (livesRef.current <= 0) {
          finishGame();
        }
      }
      return;
    }

    reactionSumRef.current += reactionMs;
    reactionCountRef.current += 1;
    hitsRef.current += 1;
    setHits(hitsRef.current);

    comboRef.current += 1;
    setCombo(comboRef.current);
    if (comboRef.current > maxComboRef.current) {
      maxComboRef.current = comboRef.current;
      setMaxCombo(maxComboRef.current);
    }

    const mult = getMultiplier(comboRef.current);
    const speedRatio = Math.max(0, 1 - reactionMs / target.lifetimeMs);
    const speedBonus = Math.round(speedRatio * 60);
    const basePts = target.kind === 'gold' ? 300 : 100;
    const gained = (basePts + speedBonus) * mult;

    scoreRef.current += gained;
    setScore(scoreRef.current);

    if (target.kind === 'gold') {
      sound.bonus();
      addRipple(target.x, target.y, '#facc15');
      if (modeCfg.durationSec !== null) {
        timeLeftRef.current += 1000;
        setTimeLeftMs(timeLeftRef.current);
        addPopup(target.x, target.y, `+${gained} • +1s`, '#facc15');
      } else {
        addPopup(target.x, target.y, `+${gained} ★`, '#facc15');
      }
    } else {
      sound.hit(comboRef.current);
      addRipple(target.x, target.y, '#22d3ee');
      const label = mult > 1 ? `+${gained} x${mult}` : `+${gained}`;
      addPopup(target.x, target.y, label, mult >= 4 ? '#34d399' : '#22d3ee');
    }
  };

  const handleArenaMiss = () => {
    if (phaseRef.current !== 'playing') return;
    sound.miss();
    missesRef.current += 1;
    setMisses(missesRef.current);
    comboRef.current = 0;
    setCombo(0);
    scoreRef.current = Math.max(0, scoreRef.current - 25);
    setScore(scoreRef.current);
    if (mode === 'survival') {
      livesRef.current = Math.max(0, livesRef.current - 1);
      setLives(livesRef.current);
      triggerShake();
      if (livesRef.current <= 0) {
        finishGame();
      }
    }
  };

  const totalClicks = hits + misses;
  const accuracy = totalClicks > 0 ? Math.round((hits / totalClicks) * 1000) / 10 : 100;
  const multiplier = getMultiplier(combo);
  const avgReactionMs =
    reactionCountRef.current > 0
      ? Math.round(reactionSumRef.current / reactionCountRef.current)
      : 0;

  return (
    <div className="game-layout">
      {/* Mode selector */}
      <div className="mode-bar">
        {GAME_MODES.filter((m) => m.game === 'pulsestrike').map((m) => (
          <button
            key={m.id}
            type="button"
            disabled={phase === 'playing'}
            className={`mode-pill ${mode === m.id ? 'active' : ''}`}
            onClick={() => onModeChange(m.id)}
          >
            <span className="mode-pill-title">{m.label}</span>
            <span className="mode-pill-badge">{m.shortLabel}</span>
          </button>
        ))}
      </div>

      {/* HUD */}
      <div className="hud-grid">
        <div className="hud-card highlight">
          <span className="hud-label">Score</span>
          <span className="hud-value mono">{score.toLocaleString('fr-FR')}</span>
        </div>
        <div className="hud-card">
          <span className="hud-label">
            <Flame size={13} /> Combo
          </span>
          <span className={`hud-value mono ${multiplier >= 4 ? 'glow-green' : multiplier >= 2 ? 'glow-cyan' : ''}`}>
            x{multiplier} <small>({combo})</small>
          </span>
        </div>
        <div className="hud-card">
          <span className="hud-label">
            {modeCfg.durationSec !== null ? <Timer size={13} /> : <Heart size={13} />}
            {modeCfg.durationSec !== null ? 'Chrono' : 'Vies'}
          </span>
          <span className="hud-value mono">
            {modeCfg.durationSec !== null ? (
              <span className={timeLeftMs <= 5000 && phase === 'playing' ? 'glow-rose' : ''}>
                {(timeLeftMs / 1000).toFixed(1)}s
              </span>
            ) : (
              <span className="lives-row">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Heart
                    key={i}
                    size={18}
                    className={i < lives ? 'life-on' : 'life-off'}
                    fill={i < lives ? '#fb7185' : 'none'}
                  />
                ))}
              </span>
            )}
          </span>
        </div>
        <div className="hud-card">
          <span className="hud-label">
            <Crosshair size={13} /> Précision
          </span>
          <span className="hud-value mono">{accuracy.toFixed(0)}%</span>
        </div>
      </div>

      {/* Interactive Arena */}
      <div
        className={`arena ${phase === 'playing' ? 'arena-active' : ''} ${shake ? 'arena-shake' : ''}`}
        onPointerDown={handleArenaMiss}
      >
        {/* Ripples */}
        {ripples.map((r) => (
          <span
            key={r.id}
            className="arena-ripple"
            style={{
              left: `${r.x}%`,
              top: `${r.y}%`,
              borderColor: r.color,
            }}
          />
        ))}

        {/* Floating popups */}
        {popups.map((p) => (
          <span
            key={p.id}
            className="arena-popup mono"
            style={{ left: `${p.x}%`, top: `${p.y}%`, color: p.color }}
          >
            {p.text}
          </span>
        ))}

        {/* Targets */}
        {phase === 'playing' &&
          targets.map((t) => {
            const elapsed = nowTick - t.spawnedAt;
            const remaining = Math.max(0, 1 - elapsed / t.lifetimeMs);
            const ringScale = 0.35 + remaining * 0.65;
            return (
              <button
                key={t.id}
                type="button"
                className={`target target-${t.kind}`}
                style={{
                  left: `${t.x}%`,
                  top: `${t.y}%`,
                  width: `${t.size}px`,
                  height: `${t.size}px`,
                }}
                onPointerDown={(e) => handleTargetPointerDown(e, t)}
                aria-label={t.kind === 'bomb' ? 'Bombe' : 'Cible'}
              >
                <span
                  className="target-ring"
                  style={{ transform: `scale(${ringScale})` }}
                />
                {t.kind === 'gold' ? (
                  <Sparkles size={Math.round(t.size * 0.42)} />
                ) : t.kind === 'bomb' ? (
                  <Bomb size={Math.round(t.size * 0.42)} />
                ) : (
                  <span className="target-core" />
                )}
              </button>
            );
          })}

        {/* Idle Overlay */}
        {phase === 'idle' && (
          <div className="arena-overlay" onPointerDown={(e) => e.stopPropagation()}>
            <div className="overlay-badge">
              <Zap size={14} /> {modeCfg.label}
            </div>
            <h2 className="overlay-title">Clique vite. Enchaîne les combos.</h2>
            <p className="overlay-desc">{modeCfg.description}</p>
            <div className="legend-row">
              <span className="legend-item">
                <i className="dot dot-cyan" /> Cible (+100)
              </span>
              <span className="legend-item">
                <i className="dot dot-gold" /> Bonus (+300 / +1s)
              </span>
              <span className="legend-item">
                <i className="dot dot-rose" /> Bombe (à éviter)
              </span>
            </div>
            <button type="button" className="btn-primary btn-xl" onClick={startGame}>
              <Play size={20} fill="currentColor" /> Lancer la partie
            </button>
            {!isAuthenticated && (
              <p className="overlay-hint">
                Mode entraînement actif.{' '}
                <button type="button" className="link-btn" onClick={onLoginClick}>
                  Connecte-toi via oussamma.tn
                </button>{' '}
                pour apparaître dans le classement !
              </p>
            )}
          </div>
        )}

        {/* Finished Overlay */}
        {phase === 'finished' && (
          <div className="arena-overlay" onPointerDown={(e) => e.stopPropagation()}>
            {submitResult?.is_new_champion ? (
              <div className="overlay-badge badge-gold">
                <Trophy size={14} /> NOUVEAU CHAMPION !
              </div>
            ) : submitResult?.is_personal_best ? (
              <div className="overlay-badge badge-green">
                <Sparkles size={14} /> NOUVEAU RECORD PERSONNEL !
              </div>
            ) : (
              <div className="overlay-badge">Partie terminée</div>
            )}

            <div className="result-score mono">{score.toLocaleString('fr-FR')} pts</div>

            <div className="result-stats">
              <div>
                <span className="result-k">Touchées</span>
                <span className="result-v mono">{hits}</span>
              </div>
              <div>
                <span className="result-k">Précision</span>
                <span className="result-v mono">{accuracy.toFixed(1)}%</span>
              </div>
              <div>
                <span className="result-k">Combo max</span>
                <span className="result-v mono">{maxCombo}</span>
              </div>
              <div>
                <span className="result-k">Réflexe moy.</span>
                <span className="result-v mono">{avgReactionMs > 0 ? `${avgReactionMs}ms` : '—'}</span>
              </div>
            </div>

            {saving && <p className="overlay-hint">Enregistrement du score…</p>}
            {submitError && <p className="overlay-error">{submitError}</p>}
            {submitResult && (
              <p className="overlay-saved">
                Classé <strong>#{submitResult.rank}</strong> sur <strong>{modeCfg.label}</strong>
              </p>
            )}
            {!isAuthenticated && (
              <p className="overlay-hint">
                Score non enregistré —{' '}
                <button type="button" className="link-btn" onClick={onLoginClick}>
                  connecte-toi avec oussamma.tn
                </button>{' '}
                pour entrer dans le classement.
              </p>
            )}

            <button type="button" className="btn-primary btn-xl" onClick={startGame}>
              <RotateCcw size={18} /> Rejouer
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
