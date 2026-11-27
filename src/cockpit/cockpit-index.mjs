// 变焦驾驶舱索引门面（默认使用零治理通用适配器，支持外部注入自定义宿主适配器）
import {
  createGenericCockpitAdapter,
  extractFullHeaderComment,
  GENERIC_COCKPIT_ADAPTER,
  kneedleElbowCount
} from './adapter-protocol.mjs';

export { createGenericCockpitAdapter, extractFullHeaderComment, GENERIC_COCKPIT_ADAPTER, kneedleElbowCount };

export function resolveCockpitAdapter(adapterOpt) {
  if (adapterOpt && typeof adapterOpt === 'object' && typeof adapterOpt.buildIndex === 'function') return adapterOpt;
  return GENERIC_COCKPIT_ADAPTER;
}

export function buildCockpitGraphIndex(projectRoot, opts = {}) {
  const adapter = resolveCockpitAdapter(opts.adapter);
  return adapter.buildIndex(projectRoot);
}
