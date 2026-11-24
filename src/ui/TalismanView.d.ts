import type { TalismanPrompt } from '../engine/prompts';
import type { General } from '../game/types';
import type { TalismanOutcome } from '../systems/TalismanSystem';
import type { TalismanStroke } from '../systems/TalismanRules.js';

type Figures = [defender: General, attacker: General];

export class TalismanView {
  constructor(parent: HTMLElement);
  ask(prompt: TalismanPrompt, figures: Figures): Promise<TalismanStroke | null>;
  result(outcome: TalismanOutcome, figures: Figures, side: 'a' | 'b'): Promise<void>;
  cancelInput(): void;
  close(): void;
}
