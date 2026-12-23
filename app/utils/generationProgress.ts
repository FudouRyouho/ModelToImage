export type GenerationProgress =
  | { phase: 'encoding'; ratio: number }
  | { phase: 'loading' }
  | { phase: 'rendering'; done: number; total: number }
  | { phase: 'saving' };

export interface ProgressDescription {
  /** Changes once per phase, so it is safe to announce. */
  name: string;
  label: string;
  /** Absent when the phase has no measurable amount. */
  percent?: number;
}

export function describeProgress(
  progress: GenerationProgress,
): ProgressDescription {
  switch (progress.phase) {
    case 'loading':
      return { name: 'Loading model', label: 'Loading model' };
    case 'rendering':
      return {
        name: 'Rendering',
        label: `Rendering ${progress.done}/${progress.total}`,
        percent: Math.round((progress.done / progress.total) * 100),
      };
    case 'encoding': {
      const percent = Math.round(progress.ratio * 100);
      return { name: 'Encoding', label: `Encoding ${percent}%`, percent };
    }
    case 'saving':
      return { name: 'Saving files', label: 'Saving files' };
  }
}
