import { afterAll } from 'vitest';
import { closeAllCbmHandles } from '../src/core/cockpit-cbm.mjs';

afterAll(() => {
  closeAllCbmHandles();
});
