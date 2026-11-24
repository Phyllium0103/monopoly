import type { AlchemyEntrant } from './AlchemySystem';
import { catalog } from './TalismanPatterns.js';
import { computerTrace, height, limit, preparePattern, scoreStroke, width, type TalismanModel, type TalismanScore, type TalismanStroke } from './TalismanRules.js';

export const TALISMAN_MAX_POINTS = 1200;

export interface TalismanRound {
  motif: number;
  attacker: AlchemyEntrant;
  defender: AlchemyEntrant;
}

export interface TalismanTrial extends TalismanStroke {
  result: TalismanScore;
}

export interface TalismanOutcome {
  round: TalismanRound;
  attack: TalismanTrial;
  defense: TalismanTrial;
  winner: 'a' | 'b' | 'draw';
}

export function talismanMotif(): number {
  return catalog[Math.floor(Math.random() * catalog.length)].number;
}

export function talismanModel(motif: number): TalismanModel {
  return preparePattern(catalog.find(pattern => pattern.number === motif)!);
}

export function talismanStroke(answer: unknown): TalismanStroke | null {
  if (!answer || typeof answer !== 'object') return null;
  const { points, elapsed } = answer as Partial<TalismanStroke>;
  if (typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed < 0 || elapsed > limit ||
      !Array.isArray(points) || points.length > TALISMAN_MAX_POINTS) return null;
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 2) return null;
    const [x, y] = point;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > width || y < 0 || y > height) return null;
  }
  return { points, elapsed: Math.round(elapsed) };
}

export function talismanTrial(model: TalismanModel, skill: number, answer: unknown): TalismanTrial {
  const stroke = talismanStroke(answer) ?? computerTrace(model, skill);
  return { ...stroke, result: scoreStroke(stroke.points, stroke.elapsed, model) };
}
