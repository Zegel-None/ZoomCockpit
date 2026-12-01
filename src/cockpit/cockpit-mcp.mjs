// 驾驶舱零依赖 stdio MCP 服务（双帧缓冲传输 + JSON-RPC 2.0 生命周期，<= 350 行）
import { existsSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { SOURCE_EVIDENCE_ID } from './cockpit-evidence.mjs';

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const posIntProp = (description) => ({ type: 'integer', minimum: 1, description });
const rootProp = { type: 'string', minLength: 1, description: '可选目标代码仓库根目录（相对或绝对路径，默认当前工作目录）' };
const requiredRootProp = { type: 'string', minLength: 1, description: '目标代码仓库根目录绝对路径（必填，多工作区安全模式）' };

export function buildMcpTools(toolPrefix = '', brandName = 'ZoomCockpit', opts = {}) {
  const p = String(toolPrefix ?? '');
  const requireRoot = Boolean(opts?.requireRoot);
  const rootField = requireRoot ? requiredRootProp : rootProp;
  const locateName = `${p}locate`;
  return [
    {
      name: `${p}brief`,
      description: `生成 ${brandName} Zoom-0 全局根视口，或传入 focus 生成围绕指定文件/任务的动态焦点地图。`,
      inputSchema: {
        type: 'object',
        properties: {
          focus: { type: 'string', minLength: 1, description: '可选焦点文件（逗号分隔相对路径）或任务描述，生成个性化焦点地图' },
          budget: posIntProp('可选 token 预算上限（正整数）'),
          root: rootField
        },
        ...(requireRoot ? { required: ['root'] } : {}),
        additionalProperties: false
      }
    },
    {
      name: locateName,
      description: '按任务语义排序相关文件，包括跨文件依赖；会自动降权本会话已通过 zoom 读取且未改动的文件。已知精确字面量时直接搜索。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', minLength: 1, description: '任务描述或关键词' },
          budget: posIntProp('可选 token 预算上限（正整数）'),
          k: posIntProp('可选返回候选数量上限（正整数）'),
          compact: { type: 'boolean', description: '仅返回排序候选和命中依据的预算内 JSON' },
          anchor: { type: 'string', minLength: 1, description: '可选的已知文件。与 compact 同用，默认只找此文件依赖的源码文件' },
          anchorMode: { type: 'string', enum: ['outgoing', 'both'], description: '锚点扩散方向：outgoing（默认下游依赖）或 both（双向邻域+未索引自动降级）' },
          intent: { type: 'string', enum: ['auto', 'explore', 'test', 'impact', 'trace'], description: '可选意图路由：auto 自动识别测试/变更影响，test 纳入单测，impact 融合波及面' },
          changed: { type: 'array', items: { type: 'string', minLength: 1 }, description: '可选改动文件列表，自动融合调用方与 ≤3 跳关联测试' },
          withSymbols: { type: 'boolean', description: '与 compact 同用时附带每文件前 3 个导出符号及 [startLine-endLine] 坐标，一步直达源码' },
          excludeSeen: { type: 'array', items: { type: 'string', minLength: 1 }, description: '可选已读文件路径列表，排序时降权避免重复推荐' },
          includeSeen: { type: 'boolean', description: '设为 true 时跳过本会话自动已读降权，全量重排' },
          includeTests: { type: 'boolean', description: '设为 true 时将测试文件纳入候选池' },
          includeAux: { type: 'boolean', description: '设为 true 时将 docs/examples/fixtures 等非核心目录与核心源码同等参与排序' },
          contextPack: { type: 'boolean', description: '设为 true 时附带精度优先 AST 完整目标函数源码 + 导入声明 + 1跳契约摘要包，省去二次逐文件读取' },
          rerank: { type: 'boolean', description: '可选本地离线 ONNX 跨编码器精排开关（已安装模型时默认开启，传 false 可跳过精排）' },
          rerankTop: posIntProp('可选重排候选池大小（默认 20）'),
          root: rootField
        },
        required: requireRoot ? ['query', 'root'] : ['query'],
        additionalProperties: false
      }
    },
    {
      name: `${p}zoom`,
      description: '图谱下钻查看目录组、文件骨架、双向调用链或源码切片（若 source 与 skeleton 同为 true，source 优先）。',
      inputSchema: {
        type: 'object',
        properties: {
          targets: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 }, description: '组编号、文件[:起-止]或符号列表' },
          skeleton: { type: 'boolean', description: '仅输出文件骨架摘要' },
          source: { type: 'boolean', description: '直读源码切片（优先级高于 skeleton）' },
          compact: { type: 'boolean', description: '与 source 同用返回源码与指纹，或与 skeleton 同用返回单文件的符号行段' },
          symbol: { type: 'string', minLength: 1, description: '单文件紧凑骨架的名称筛选，或用 source 读取文件内唯一的精确符号。' },
          expectedSha256: { type: 'string', pattern: '^[a-f0-9]{64}$', description: '可选的单个紧凑源码目标的已读文件指纹' },
          evidence: { type: 'boolean', description: '随紧凑源码行段返回可跨轮校验的证据 ID。' },
          priorEvidenceId: { type: 'string', pattern: SOURCE_EVIDENCE_ID.source, description: '仅用于仍保有原始源码的行段。匹配时返回 unchanged 并省略源码。' },
          relocateIdentical: { type: 'boolean', description: '证据过期时，在同文件内查找唯一的相同源码片段并返回新行号。' },
          recoverSymbol: { type: 'string', description: '证据过期后按已知的同文件精确符号名重新定位并读取源码。' },
          budget: posIntProp('可选 token 预算上限（正整数）'),
          root: rootField
        },
        required: requireRoot ? ['targets', 'root'] : ['targets'],
        additionalProperties: false
      }
    },
    {
      name: `${p}impact`,
      description: '分析文件或符号改动的多跳影响面、调用方及关联测试命令。',
      inputSchema: {
        type: 'object',
        properties: {
          targets: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 }, description: '改动文件路径或锚点列表' },
          compact: { type: 'boolean', description: '返回预算内的影响路径、证据类型和验证命令。' },
          budget: posIntProp('可选 token 预算上限（正整数）'),
          root: rootField
        },
        required: requireRoot ? ['targets', 'root'] : ['targets'],
        additionalProperties: false
      }
    }
  ];
}

export const MCP_TOOLS = buildMcpTools('', 'ZoomCockpit');

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const jsonRpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message } });

export function encodeMcpMessage(msg, mode = 'ndjson') {
  const json = JSON.stringify(msg);
  if (mode === 'content-length') {
    const body = Buffer.from(json, 'utf8');
    return Buffer.concat([Buffer.from(`Content-Length: ${body.byteLength}\r\n\r\n`, 'ascii'), body]);
  }
  return Buffer.from(`${json}\n`, 'utf8');
}

function trimLeadingWs(buf) {
  let i = 0;
  while (i < buf.length && (buf[i] === 0x0d || buf[i] === 0x0a || buf[i] === 0x20 || buf[i] === 0x09)) i++;
  return i > 0 ? buf.subarray(i) : buf;
}

function findHeaderSeparator(buf) {
  const crlf = buf.indexOf('\r\n\r\n');
  const lflf = buf.indexOf('\n\n');
  if (crlf !== -1 && (lflf === -1 || crlf < lflf)) return { idx: crlf, sepLen: 4 };
  return lflf !== -1 ? { idx: lflf, sepLen: 2 } : null;
}

function parseHeaderFrame(buf, isEof) {
  const sep = findHeaderSeparator(buf);
  if (!sep) return isEof ? { status: 'error', mode: 'content-length', rest: Buffer.alloc(0) } : { status: 'need-more', rest: buf };
  const hdrText = buf.subarray(0, sep.idx).toString('ascii');
  const m = hdrText.match(/^content-length:\s*(\d+)\s*$/im);
  const bodyStart = sep.idx + sep.sepLen;
  const len = m ? Number(m[1]) : -1;
  if (!Number.isSafeInteger(len) || len < 0) return { status: 'error', mode: 'content-length', rest: buf.subarray(bodyStart) };
  if (buf.length < bodyStart + len) {
    return isEof ? { status: 'error', mode: 'content-length', rest: Buffer.alloc(0) } : { status: 'need-more', rest: buf };
  }
  return {
    status: 'frame',
    mode: 'content-length',
    rawText: buf.subarray(bodyStart, bodyStart + len).toString('utf8'),
    rest: buf.subarray(bodyStart + len)
  };
}

function consumeNdjsonFrame(buf, isEof, mode = 'ndjson') {
  const nl = buf.indexOf(0x0a);
  if (nl === -1) {
    return isEof ? { status: 'frame', mode, rawText: buf.toString('utf8'), rest: Buffer.alloc(0) } : { status: 'need-more', rest: buf };
  }
  const end = (nl > 0 && buf[nl - 1] === 0x0d) ? nl - 1 : nl;
  return { status: 'frame', mode, rawText: buf.subarray(0, end).toString('utf8'), rest: buf.subarray(nl + 1) };
}

function consumeNextFrame(rawBuf, isEof, fallbackMode) {
  const buf = trimLeadingWs(rawBuf);
  if (buf.length === 0) return { status: 'need-more', rest: buf };
  if (buf[0] === 0x7b || buf[0] === 0x5b) return consumeNdjsonFrame(buf, isEof, 'ndjson');
  const prefix = buf.subarray(0, Math.min(16, buf.length)).toString('ascii').toLowerCase();
  if (prefix.startsWith('content-length:') || prefix.startsWith('content-type:')) return parseHeaderFrame(buf, isEof);
  const nl = buf.indexOf(0x0a);
  if (nl === -1) {
    return isEof ? consumeNdjsonFrame(buf, true, fallbackMode) : { status: 'need-more', rest: buf };
  }
  return consumeNdjsonFrame(buf, isEof, fallbackMode);
}

function findUnknownArgKey(args, allowed) {
  return Object.keys(args).find((k) => !allowed.includes(k)) || null;
}

function validatePosInt(val, name) {
  if (val === undefined) return { ok: true, value: undefined };
  if (typeof val !== 'number') return { rpcError: `${name} must be an integer` };
  if (!Number.isInteger(val) || val < 1) return { toolError: `参数错误：${name} 必须为正整数。` };
  return { ok: true, value: val };
}

function resolveCallRoot(args, baseRoot, requireRoot = false) {
  if (args.root === undefined) {
    if (requireRoot) {
      return { toolError: '参数错误：当前 MCP 服务启用了 --require-root（多工作区安全模式），调用时必须显式传入目标代码仓库路径 root。' };
    }
    return { ok: true, root: baseRoot };
  }
  if (typeof args.root !== 'string' || args.root.trim() === '') return { rpcError: 'root must be a non-empty string' };
  const target = isAbsolute(args.root) ? resolve(args.root) : resolve(baseRoot, args.root);
  if (!existsSync(target)) return { toolError: `参数错误：目标目录不存在：${target}` };
  return { ok: true, root: target };
}

function buildLocateOrBriefArgv(baseCmd, rawName, args, extraSeen = []) {
  const allowed = baseCmd === 'brief'
    ? ['budget', 'root', 'focus']
    : ['query', 'budget', 'k', 'root', 'compact', 'anchor', 'anchorMode', 'intent', 'changed', 'withSymbols', 'excludeSeen', 'includeSeen', 'includeTests', 'includeAux', 'contextPack', 'rerank', 'rerankTop'];
  const badKey = findUnknownArgKey(args, allowed);
  if (badKey) return { rpcError: `Unknown argument for ${rawName}: ${badKey}` };
  const bCheck = validatePosInt(args.budget, 'budget');
  if (!bCheck.ok) return bCheck;
  if (baseCmd === 'brief') {
    if (args.focus !== undefined && (typeof args.focus !== 'string' || !args.focus.trim())) {
      return { rpcError: 'focus must be a non-empty string' };
    }
    const argv = ['brief'];
    if (args.focus) argv.push('--focus', args.focus.trim());
    if (bCheck.value) argv.push('--budget', String(bCheck.value));
    return { ok: true, argv };
  }
  if (typeof args.query !== 'string') return { rpcError: 'query must be a string' };
  if (args.compact !== undefined && typeof args.compact !== 'boolean') return { rpcError: 'compact must be boolean' };
  if (args.includeSeen !== undefined && typeof args.includeSeen !== 'boolean') return { rpcError: 'includeSeen must be boolean' };
  if (args.includeTests !== undefined && typeof args.includeTests !== 'boolean') return { rpcError: 'includeTests must be boolean' };
  if (args.includeAux !== undefined && typeof args.includeAux !== 'boolean') return { rpcError: 'includeAux must be boolean' };
  if (args.contextPack !== undefined && typeof args.contextPack !== 'boolean') return { rpcError: 'contextPack must be boolean' };
  if (args.withSymbols !== undefined && typeof args.withSymbols !== 'boolean') return { rpcError: 'withSymbols must be boolean' };
  if (args.rerank !== undefined && typeof args.rerank !== 'boolean') return { rpcError: 'rerank must be boolean' };
  const rtCheck = validatePosInt(args.rerankTop, 'rerankTop');
  if (!rtCheck.ok) return rtCheck;
  if (args.anchorMode !== undefined && args.anchorMode !== 'outgoing' && args.anchorMode !== 'both') {
    return { rpcError: 'anchorMode must be outgoing or both' };
  }
  if (args.intent !== undefined && !['auto', 'explore', 'test', 'impact', 'trace'].includes(args.intent)) {
    return { rpcError: 'intent must be one of auto, explore, test, impact, trace' };
  }
  if (args.changed !== undefined && (!Array.isArray(args.changed) || args.changed.some((s) => typeof s !== 'string' || !s.trim()))) {
    return { rpcError: 'changed must be an array of non-empty strings' };
  }
  if (args.excludeSeen !== undefined && (!Array.isArray(args.excludeSeen) || args.excludeSeen.some((s) => typeof s !== 'string' || !s.trim()))) {
    return { rpcError: 'excludeSeen must be an array of non-empty strings' };
  }
  if (args.anchor !== undefined && (typeof args.anchor !== 'string' || !args.anchor.trim())) return { rpcError: 'anchor must be a non-empty file path' };
  if (args.anchor !== undefined && !args.compact) return { toolError: 'anchor requires compact: true' };
  const kCheck = validatePosInt(args.k, 'k');
  if (!kCheck.ok) return kCheck;
  if (args.query.trim() === '') return { toolError: '参数错误：query 不能为空。' };
  const argv = ['locate'];
  if (bCheck.value) argv.push('--budget', String(bCheck.value));
  if (kCheck.value) argv.push('--k', String(kCheck.value));
  if (args.compact) argv.push('--compact');
  if (args.anchor !== undefined) argv.push('--anchor', args.anchor);
  if (args.anchorMode !== undefined) argv.push('--anchor-mode', args.anchorMode);
  if (args.intent !== undefined) argv.push('--intent', args.intent);
  if (args.changed?.length) argv.push('--changed', args.changed.map((s) => s.trim()).join(','));
  if (args.withSymbols) argv.push('--with-symbols');
  if (args.includeTests) argv.push('--include-tests');
  if (args.includeAux) argv.push('--include-aux');
  if (args.contextPack) argv.push('--context-pack');
  if (args.rerank === true) argv.push('--rerank');
  else if (args.rerank === false) argv.push('--no-rerank');
  if (rtCheck.value) argv.push('--rerank-top', String(rtCheck.value));
  const mergedSeen = args.anchor !== undefined
    ? []
    : [...new Set([
        ...(args.includeSeen ? [] : extraSeen),
        ...((args.excludeSeen || []).map((s) => s.trim().replace(/\\/g, '/').replace(/^\.\//, '')))
      ])].filter(Boolean);
  if (mergedSeen.length > 0) argv.push('--exclude-seen', mergedSeen.join(','));
  argv.push('--', args.query);
  return { ok: true, argv };
}

function validateZoomAndTargets(baseCmd, args) {
  if (!Array.isArray(args.targets) || args.targets.some((t) => typeof t !== 'string')) {
    return { rpcError: 'targets must be an array of strings' };
  }
  if (baseCmd === 'zoom') {
    if (args.skeleton !== undefined && typeof args.skeleton !== 'boolean') return { rpcError: 'skeleton must be boolean' };
    if (args.source !== undefined && typeof args.source !== 'boolean') return { rpcError: 'source must be boolean' };
    if (args.compact !== undefined && typeof args.compact !== 'boolean') return { rpcError: 'compact must be boolean' };
    if (args.compact && !args.source && !(args.skeleton && args.targets.length === 1)) {
      return { toolError: 'compact requires source: true or a one-file skeleton' };
    }
    if (args.symbol !== undefined && (typeof args.symbol !== 'string' || !args.symbol.trim())) return { rpcError: 'symbol must be a non-empty string' };
    if (args.symbol !== undefined && (!args.compact || (!args.skeleton && !args.source) || args.targets.length !== 1 || args.priorEvidenceId)) {
      return { toolError: 'symbol requires one compact file target in skeleton or source mode, without prior evidence' };
    }
    if (args.expectedSha256 !== undefined && (typeof args.expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(args.expectedSha256))) {
      return { rpcError: 'expectedSha256 must be a lowercase SHA-256 digest' };
    }
    if (args.expectedSha256 && (!args.compact || !args.source || args.targets.length !== 1)) {
      return { toolError: 'expectedSha256 requires one compact source target' };
    }
    if (args.evidence !== undefined && typeof args.evidence !== 'boolean') return { rpcError: 'evidence must be boolean' };
    if (args.evidence && (!args.compact || !args.source)) return { toolError: 'evidence requires compact source mode' };
    if (args.priorEvidenceId !== undefined && (typeof args.priorEvidenceId !== 'string' || !SOURCE_EVIDENCE_ID.test(args.priorEvidenceId))) {
      return { rpcError: 'priorEvidenceId must be a valid evidence ID' };
    }
    if (args.priorEvidenceId && (!args.compact || !args.source || args.targets.length !== 1)) {
      return { toolError: 'priorEvidenceId requires one compact source target' };
    }
    if (args.relocateIdentical !== undefined && typeof args.relocateIdentical !== 'boolean') return { rpcError: 'relocateIdentical must be boolean' };
    if (args.relocateIdentical && (!args.priorEvidenceId || args.expectedSha256)) {
      return { toolError: 'relocateIdentical requires priorEvidenceId and cannot be combined with expectedSha256' };
    }
    if (args.recoverSymbol !== undefined && (typeof args.recoverSymbol !== 'string' || !args.recoverSymbol.trim())) {
      return { rpcError: 'recoverSymbol must be a non-empty string' };
    }
    if (args.recoverSymbol && (!args.priorEvidenceId || args.expectedSha256)) {
      return { toolError: 'recoverSymbol requires priorEvidenceId and cannot be combined with expectedSha256' };
    }
  }
  if (args.targets.length === 0 || args.targets.some((t) => t.trim() === '')) {
    return { toolError: '参数错误：targets 不能为空数组或空白项。' };
  }
  return { ok: true };
}

function buildZoomOrImpactArgv(baseCmd, rawName, args) {
  const allowed = baseCmd === 'zoom'
    ? ['targets', 'skeleton', 'source', 'budget', 'root', 'compact', 'expectedSha256', 'symbol', 'evidence', 'priorEvidenceId', 'recoverSymbol', 'relocateIdentical']
    : ['targets', 'budget', 'root', 'compact'];
  const badKey = findUnknownArgKey(args, allowed);
  if (badKey) return { rpcError: `Unknown argument for ${rawName}: ${badKey}` };
  if (baseCmd === 'impact' && args.compact !== undefined && typeof args.compact !== 'boolean') return { rpcError: 'compact must be boolean' };
  const tCheck = validateZoomAndTargets(baseCmd, args);
  if (!tCheck.ok) return tCheck;
  const bCheck = validatePosInt(args.budget, 'budget');
  if (!bCheck.ok) return bCheck;
  const argv = [baseCmd];
  if (baseCmd === 'zoom') {
    if (args.source) argv.push('--source');
    else if (args.skeleton) argv.push('--skeleton');
    if (args.symbol !== undefined) argv.push('--symbol', args.symbol);
    if (args.expectedSha256) argv.push('--expect-sha256', args.expectedSha256);
    if (args.evidence) argv.push('--evidence');
    if (args.priorEvidenceId) argv.push('--prior-evidence-id', args.priorEvidenceId);
    if (args.relocateIdentical) argv.push('--relocate-identical');
    if (args.recoverSymbol) argv.push('--recover-symbol', args.recoverSymbol);
  }
  if (args.compact) argv.push('--compact');
  if (bCheck.value) argv.push('--budget', String(bCheck.value));
  argv.push('--', ...args.targets);
  return { ok: true, argv };
}

function formatDispatchResult(res) {
  const trimmedOut = typeof res.stdout === 'string' ? res.stdout.trim() : '';
  const isJsonStdout = trimmedOut.startsWith('{') && trimmedOut.endsWith('}');
  const firstErr = res.stderr ? res.stderr.split('\n')[0] : '';
  const appendErr = !isJsonStdout && res.stderr && firstErr && !res.stdout?.includes(firstErr);
  const text = res.stdout ? (appendErr ? `${res.stdout}\n${res.stderr}` : res.stdout) : (res.stderr || '命令执行失败');
  return { content: [{ type: 'text', text }], ...(res.exitCode !== 0 ? { isError: true } : {}) };
}

function resolveBaseToolCmd(rawName, toolPrefix) {
  if (toolPrefix && !rawName.startsWith(toolPrefix)) return null;
  const stripped = toolPrefix ? rawName.slice(toolPrefix.length) : rawName;
  return ['brief', 'locate', 'zoom', 'impact'].includes(stripped) ? stripped : null;
}

function normalizeSeenTarget(rawTarget) {
  const cleaned = String(rawTarget || '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!cleaned) return '';
  return cleaned.replace(/:\d+(?:-\d+)?$/, '');
}

function recordSessionSeen(sessionSeen, root, targets) {
  if (!sessionSeen || !root || !Array.isArray(targets)) return;
  let rootMap = sessionSeen.get(root);
  if (!rootMap) {
    rootMap = new Map();
    sessionSeen.set(root, rootMap);
  }
  for (const raw of targets) {
    const rel = normalizeSeenTarget(raw);
    if (!rel) continue;
    try {
      const st = statSync(join(root, rel));
      if (st.isFile()) rootMap.set(rel, { mtimeMs: st.mtimeMs, size: st.size });
    } catch { /* non-file zoom targets like domain ids or symbol names are ignored */ }
  }
}

function resolveActiveSessionSeen(sessionSeen, root) {
  const rootMap = sessionSeen?.get(root);
  if (!rootMap || rootMap.size === 0) return [];
  const active = [];
  for (const [rel, stamp] of rootMap.entries()) {
    try {
      const st = statSync(join(root, rel));
      if (st.isFile() && st.mtimeMs === stamp.mtimeMs && st.size === stamp.size) {
        active.push(rel);
      } else {
        rootMap.delete(rel);
      }
    } catch {
      rootMap.delete(rel);
    }
  }
  return active;
}

function handleToolCall(params, baseRoot, dispatchCommand, cfg) {
  if (!isPlainObject(params) || typeof params.name !== 'string') return { rpcError: 'Invalid tools/call params' };
  const args = params.arguments === undefined ? {} : params.arguments;
  if (!isPlainObject(args)) return { rpcError: 'arguments must be an object' };
  const { name } = params;
  const baseCmd = resolveBaseToolCmd(name, cfg.toolPrefix);
  if (!baseCmd) return { rpcError: `Unknown tool: ${name}` };
  const rootCheck = resolveCallRoot(args, baseRoot, cfg.requireRoot);
  const sessionSeenForCall = (baseCmd === 'locate' && rootCheck.ok)
    ? resolveActiveSessionSeen(cfg.sessionSeen, rootCheck.root)
    : [];
  const built = (baseCmd === 'brief' || baseCmd === 'locate')
    ? buildLocateOrBriefArgv(baseCmd, name, args, sessionSeenForCall)
    : buildZoomOrImpactArgv(baseCmd, name, args);
  if (built.rpcError) return { rpcError: built.rpcError };
  if (built.toolError) return { result: { isError: true, content: [{ type: 'text', text: built.toolError }] } };
  if (rootCheck.rpcError) return { rpcError: rootCheck.rpcError };
  if (rootCheck.toolError) return { result: { isError: true, content: [{ type: 'text', text: rootCheck.toolError }] } };
  try {
    const res = dispatchCommand(built.argv, rootCheck.root);
    const finalize = (r) => {
      if (baseCmd === 'zoom' && r.exitCode === 0) {
        recordSessionSeen(cfg.sessionSeen, rootCheck.root, args.targets);
      }
      return { result: formatDispatchResult(r) };
    };
    if (res && typeof res.then === 'function') {
      return res.then(finalize, (err) => ({ result: { isError: true, content: [{ type: 'text', text: err?.message || String(err) }] } }));
    }
    return finalize(res);
  } catch (err) {
    return { result: { isError: true, content: [{ type: 'text', text: err?.message || String(err) }] } };
  }
}

function buildInitializeResult(params, serverName) {
  const reqVer = isPlainObject(params) ? params.protocolVersion : undefined;
  const protocolVersion = SUPPORTED_VERSIONS.includes(reqVer) ? reqVer : '2024-11-05';
  return { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: serverName, version: '3.0.0' } };
}

function dispatchRpcMessage(msg, resolvedRoot, dispatchCommand, cfg) {
  if (!isPlainObject(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' || msg.method === '') {
    return jsonRpcError(isPlainObject(msg) && Object.hasOwn(msg, 'id') ? msg.id : null, -32600, 'Invalid Request');
  }
  if (!Object.hasOwn(msg, 'id') || msg.id === undefined) return null;
  const { id, method, params } = msg;
  if (method === 'initialize') return { jsonrpc: '2.0', id, result: buildInitializeResult(params, cfg.serverName) };
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: cfg.tools } };
  if (method === 'tools/call') {
    const out = handleToolCall(params, resolvedRoot, dispatchCommand, cfg);
    const wrap = (o) => (o.rpcError ? jsonRpcError(id, -32602, o.rpcError) : { jsonrpc: '2.0', id, result: o.result });
    return out && typeof out.then === 'function' ? out.then(wrap) : wrap(out);
  }
  return jsonRpcError(id, -32601, `Method not found: ${method}`);
}

export function createMcpDispatcher({
  root = process.cwd(),
  dispatchCommand,
  serverName = 'zoom-cockpit',
  toolPrefix = '',
  brandName = 'ZoomCockpit',
  requireRoot = false
} = {}) {
  if (typeof dispatchCommand !== 'function') throw new TypeError('startCockpitMcp requires dispatchCommand function');
  const resolvedRoot = resolve(root);
  const cfg = {
    serverName,
    toolPrefix,
    requireRoot: Boolean(requireRoot),
    tools: buildMcpTools(toolPrefix, brandName, { requireRoot }),
    sessionSeen: new Map()
  };
  return (msg) => dispatchRpcMessage(msg, resolvedRoot, dispatchCommand, cfg);
}

function writeMcpReply(state, payload, mode) {
  if (state.pipeClosed || state.stdout.destroyed || !state.stdout.writable) return;
  try {
    state.stdout.write(encodeMcpMessage(payload, mode));
  } catch (err) {
    if (err?.code === 'EPIPE') state.pipeClosed = true;
    else state.stderr?.write?.(`mcp write error: ${err?.message || String(err)}\n`);
  }
}

function drainMcpBuffer(state, isEof) {
  while (state.rxBuf.length > 0) {
    const step = consumeNextFrame(state.rxBuf, isEof, state.replyMode);
    state.rxBuf = step.rest;
    if (step.status === 'need-more') break;
    state.replyMode = step.mode;
    if (step.status === 'error') {
      writeMcpReply(state, jsonRpcError(null, -32700, 'Parse error'), step.mode);
      continue;
    }
    try {
      const reply = state.dispatchRpc(JSON.parse(step.rawText));
      if (reply && typeof reply.then === 'function') {
        const mode = step.mode;
        const p = reply.then(
          (resolved) => { if (resolved !== null) writeMcpReply(state, resolved, mode); },
          (err) => writeMcpReply(state, jsonRpcError(null, -32603, err?.message || String(err)), mode)
        ).finally(() => state.pending.delete(p));
        state.pending.add(p);
      } else if (reply !== null) {
        writeMcpReply(state, reply, step.mode);
      }
    } catch {
      writeMcpReply(state, jsonRpcError(null, -32700, 'Parse error'), step.mode);
    }
  }
}

export function startCockpitMcp({
  root = process.cwd(),
  dispatchCommand,
  serverName = 'zoom-cockpit',
  toolPrefix = '',
  brandName = 'ZoomCockpit',
  requireRoot = false,
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr
} = {}) {
  const dispatchRpc = createMcpDispatcher({ root, dispatchCommand, serverName, toolPrefix, brandName, requireRoot });
  const resolvedRoot = resolve(root);
  if (!existsSync(resolvedRoot)) throw new Error(`项目根目录不存在：${resolvedRoot}`);
  const state = { rxBuf: Buffer.alloc(0), replyMode: 'ndjson', pipeClosed: false, stdout, stderr, dispatchRpc, pending: new Set() };
  const onStdoutErr = (err) => {
    if (err?.code === 'EPIPE') state.pipeClosed = true;
    else stderr?.write?.(`mcp stdout error: ${err?.message || String(err)}\n`);
  };
  return new Promise((resolvePromise) => {
    stdout.on('error', onStdoutErr);
    stdin.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      state.rxBuf = state.rxBuf.length > 0 ? Buffer.concat([state.rxBuf, buf]) : buf;
      drainMcpBuffer(state, false);
    });
    stdin.on('end', () => {
      drainMcpBuffer(state, true);
      Promise.allSettled([...state.pending]).then(() => {
        stdout.off('error', onStdoutErr);
        resolvePromise(0);
      });
    });
    stdin.resume?.();
  });
}
