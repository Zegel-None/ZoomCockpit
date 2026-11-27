// @local/dsh-zoom-cockpit — DeepSeek Harness (DSH) 原生宿主插件入口
import {
  createZoomCockpitDshTools,
  loadBundledSkillRegistration,
  loadDshToolHelpers
} from './src/dsh-tools.mjs';

export const name = 'zoom-cockpit';
export const inject = ['tools', 'workingDirectory'];

const toolHelpers = await loadDshToolHelpers();
const bundledSkill = loadBundledSkillRegistration();

export function apply(ctx) {
  for (const tool of createZoomCockpitDshTools(ctx, toolHelpers)) {
    ctx.tools.register(tool);
  }
  if (bundledSkill) {
    const skillsSvc = typeof ctx.get === 'function' ? ctx.get('skills') : ctx.skills;
    if (skillsSvc && typeof skillsSvc.register === 'function') {
      skillsSvc.register(bundledSkill);
    } else if (typeof ctx.inject === 'function') {
      ctx.inject(['skills'], (innerCtx) => {
        innerCtx.skills.register(bundledSkill);
      });
    }
  }
}
