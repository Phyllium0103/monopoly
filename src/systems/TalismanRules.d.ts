export type TalismanPoint = [number, number];
export interface TalismanStroke {
  points: TalismanPoint[];
  elapsed: number;
}

export interface TalismanScore {
  accuracy: number;
  flow: number;
  time: number;
  total: number;
}

export interface TalismanPattern {
  name: string;
  knots: number[][];
  number: number;
}

export interface TalismanModel extends TalismanPattern {
  path: [number, number, number][];
  length: number;
}

export const width: number;
export const height: number;
export const limit: number;
export function preparePattern(pattern: TalismanPattern): TalismanModel;
export function scoreStroke(points: TalismanPoint[], elapsed: number, model: TalismanModel): TalismanScore;
export function computerTrace(model: TalismanModel, skill: number): TalismanStroke;
