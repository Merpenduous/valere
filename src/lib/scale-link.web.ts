import type { ScaleLink } from './scale-reader';

/** Reading a scale needs a phone. */
export const scaleLink: ScaleLink = {
  available: false,
  prepare: async () => 'unsupported',
  scan: async () => async () => undefined,
  open: async () => null,
};
