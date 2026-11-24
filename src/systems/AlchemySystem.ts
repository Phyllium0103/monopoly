import type { LordId } from '../game/types';

export const ALCHEMY_LIMIT_MS = 20_000;
export const ALCHEMY_HIDE_MS = 2_000;
const PRECISION_MS = 10;
const PENALTY_MS = 20;
const COMPUTER_PERFECT_CHANCE = .08;

export interface AlchemyEntrant {
  generalId: string;
  lord: LordId;
  skill: number;
}

export interface AlchemyRound {
  targetMs: number;
  attacker: AlchemyEntrant;
  defender: AlchemyEntrant;
}

export interface AlchemyTrial {
  elapsedMs: number;
  errorMs: number;
  score: number;
  lowerMs: number;
  upperMs: number;
}

export interface AlchemyOutcome {
  round: AlchemyRound;
  attack: AlchemyTrial;
  defense: AlchemyTrial;
  winner: 'a' | 'b' | 'draw';
}

const tolerance = (skill: number) => Math.max(0, skill) * 5;

export function alchemyTarget(): number {
  return (50 + Math.floor(Math.random() * 101)) * 100;
}

export function alchemyTrial(elapsed: number, target: number, skill: number): AlchemyTrial {
  const elapsedMs = Math.max(0, Math.min(ALCHEMY_LIMIT_MS, Math.round(elapsed / PRECISION_MS) * PRECISION_MS));
  const margin = tolerance(skill);
  const errorMs = Math.abs(elapsedMs - target);
  return {
    elapsedMs,
    errorMs,
    score: Math.max(0, 100 - Math.ceil(Math.max(0, errorMs - margin) / PENALTY_MS)),
    lowerMs: Math.max(0, Math.ceil((target - margin) / PRECISION_MS) * PRECISION_MS),
    upperMs: Math.min(ALCHEMY_LIMIT_MS, Math.floor((target + margin) / PRECISION_MS) * PRECISION_MS),
  };
}

/** Thönes & Hecht (2017), experiment 3: ~1 s SD when counting to 10 s.
 * Use ~0.8 s mean absolute error at 10 s, scale with duration and keep 8% perfect rounds. */
export function alchemyComputerTime(target: number, skill: number): number {
  const integer = (low: number, high: number) => low + Math.floor(Math.random() * (high - low + 1));
  const meanError = Math.max(700, target * .08) / PRECISION_MS;
  const perfectLimit = Math.floor(tolerance(skill) / PRECISION_MS);
  const firstMiss = perfectLimit + 1;
  const missMean = (meanError - COMPUTER_PERFECT_CHANCE * perfectLimit / 2) / (1 - COMPUTER_PERFECT_CHANCE);
  const lastMiss = Math.max(firstMiss, Math.round(2 * missMean - firstMiss));
  const direction = Math.random() < .5 ? -1 : 1;
  const steps = Math.random() < COMPUTER_PERFECT_CHANCE
    ? integer(0, perfectLimit)
    : integer(firstMiss, lastMiss);
  return Math.max(PRECISION_MS, Math.min(ALCHEMY_LIMIT_MS, target + direction * steps * PRECISION_MS));
}

export function alchemyVerdict(attack: AlchemyTrial, defense: AlchemyTrial): AlchemyOutcome['winner'] {
  const difference = attack.score - defense.score || defense.errorMs - attack.errorMs;
  return difference > 0 ? 'a' : difference < 0 ? 'b' : 'draw';
}
