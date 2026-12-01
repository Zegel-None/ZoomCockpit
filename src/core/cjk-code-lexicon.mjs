// Deterministic offline CJK-to-English software engineering concept bridge (zero external deps, host-agnostic L1 core)
// Ensures pure-Chinese or mixed-language bug reports retain lexical recall even in Zero-Model ablation mode,
// while complementing multilingual static ONNX embeddings in Full Neuro-Symbolic mode.

const CJK_CONCEPT_ENTRIES = [
  ['流量复制', ['traffic', 'mirror', 'duplicate', 'copy', 'shadow', 'replay']],
  ['流量镜像', ['traffic', 'mirror', 'shadow', 'replay']],
  ['自动缓存', ['cache', 'cached', 'autocache']],
  ['删除缓存', ['delete', 'del', 'evict', 'invalidate', 'remove', 'cache']],
  ['清理缓存', ['clear', 'clean', 'evict', 'purge', 'invalidate', 'cache']],
  ['缓存失效', ['cache', 'invalidate', 'expire', 'ttl', 'evict']],
  ['缓存穿透', ['cache', 'penetration', 'singleflight', 'barrier', 'placeholder']],
  ['缓存击穿', ['cache', 'breakdown', 'singleflight', 'Flight', 'lock']],
  ['缓存雪崩', ['cache', 'avalanche', 'jitter', 'expire', 'ttl']],
  ['未导出', ['unexported', 'export', 'public', 'expose', 'del', 'take']],
  ['不导出', ['unexported', 'export', 'public', 'expose']],
  ['反序列化', ['deserialize', 'unmarshal', 'decode', 'parse', 'json']],
  ['序列化', ['serialize', 'marshal', 'encode', 'json', 'codec']],
  ['负载均衡', ['loadbalance', 'balancer', 'selector', 'picker', 'weight']],
  ['熔断器', ['breaker', 'circuitbreaker', 'fuse', 'trip']],
  ['限流器', ['limiter', 'ratelimit', 'tokenlimit', 'periodlimit', 'quota']],
  ['拦截器', ['interceptor', 'filter', 'middleware', 'aspect']],
  ['过滤器', ['filter', 'interceptor', 'predicate']],
  ['中间件', ['middleware', 'handler', 'interceptor', 'chain']],
  ['连接池', ['pool', 'conn', 'connection', 'idle', 'maxopen']],
  ['线程池', ['threadpool', 'executor', 'worker', 'pool']],
  ['协程池', ['gopool', 'worker', 'goroutine', 'pool']],
  ['空指针', ['null', 'nil', 'npe', 'pointer', 'dereference']],
  ['内存泄漏', ['leak', 'memory', 'gc', 'dispose', 'release', 'close']],
  ['死锁', ['deadlock', 'lock', 'mutex', 'rwmutex', 'wait']],
  ['并发', ['concurrent', 'concurrency', 'parallel', 'race', 'sync', 'atomic']],
  ['竞态', ['race', 'atomic', 'mutex', 'lock']],
  ['缓存', ['cache', 'cached', 'lru', 'redis']],
  ['删除', ['delete', 'del', 'remove', 'drop', 'erase', 'evict']],
  ['移除', ['remove', 'delete', 'del', 'detach', 'unset']],
  ['淘汰', ['evict', 'eviction', 'lru', 'expire']],
  ['失效', ['invalidate', 'expire', 'stale', 'ttl']],
  ['过期', ['expire', 'expired', 'expiration', 'ttl', 'deadline']],
  ['导出', ['export', 'exported', 'expose', 'public']],
  ['流量', ['traffic', 'flow', 'route', 'stream']],
  ['复制', ['copy', 'duplicate', 'clone', 'replicate', 'mirror']],
  ['镜像', ['mirror', 'shadow', 'image']],
  ['路由', ['route', 'router', 'routing', 'dispatch', 'path']],
  ['转发', ['forward', 'proxy', 'redirect', 'relay', 'dispatch']],
  ['代理', ['proxy', 'agent', 'delegate', 'gateway']],
  ['网关', ['gateway', 'proxy', 'ingress', 'router']],
  ['超时', ['timeout', 'deadline', 'context', 'expire']],
  ['重试', ['retry', 'backoff', 'attempt', 'redeliver']],
  ['限流', ['limit', 'limiter', 'ratelimit', 'throttle', 'quota']],
  ['熔断', ['breaker', 'circuit', 'fallback', 'degrade']],
  ['降级', ['degrade', 'fallback', 'downgrade']],
  ['注册中心', ['registry', 'register', 'discovery', 'nacos', 'zookeeper', 'etcd']],
  ['服务发现', ['discovery', 'resolver', 'endpoint', 'registry']],
  ['注册', ['register', 'registry', 'signup', 'bind']],
  ['订阅', ['subscribe', 'subscriber', 'watch', 'listener']],
  ['发布', ['publish', 'publisher', 'emit', 'dispatch']],
  ['消费', ['consume', 'consumer', 'handler', 'worker']],
  ['队列', ['queue', 'mq', 'channel', 'buffer', 'deque']],
  ['延迟', ['delay', 'latency', 'deferred', 'timer']],
  ['定时', ['cron', 'timer', 'schedule', 'scheduler', 'ticker']],
  ['心跳', ['heartbeat', 'ping', 'keepalive', 'health']],
  ['健康检查', ['health', 'check', 'probe', 'readiness', 'liveness']],
  ['配置', ['config', 'conf', 'configuration', 'setting', 'option']],
  ['环境变量', ['env', 'environ', 'getenv', 'config']],
  ['参数', ['param', 'parameter', 'arg', 'argument', 'option', 'flag']],
  ['解析', ['parse', 'parser', 'resolve', 'resolver', 'decode', 'unmarshal']],
  ['校验', ['validate', 'validator', 'verify', 'check']],
  ['验证', ['verify', 'validate', 'auth', 'check']],
  ['鉴权', ['auth', 'authorize', 'authentication', 'permission', 'token', 'jwt']],
  ['权限', ['permission', 'role', 'acl', 'rbac', 'policy', 'access']],
  ['登录', ['login', 'signin', 'session', 'auth', 'credential']],
  ['令牌', ['token', 'jwt', 'oauth', 'refresh', 'bearer']],
  ['签名', ['sign', 'signature', 'hmac', 'digest', 'verify']],
  ['加密', ['encrypt', 'cipher', 'crypto', 'hash', 'tls']],
  ['解密', ['decrypt', 'decipher', 'crypto']],
  ['事务', ['transaction', 'tx', 'transact', 'commit', 'rollback']],
  ['回滚', ['rollback', 'undo', 'revert', 'abort']],
  ['主键', ['primary', 'id', 'key', 'pk']],
  ['索引', ['index', 'idx', 'cursor', 'lookup']],
  ['查询', ['query', 'find', 'select', 'search', 'lookup', 'get']],
  ['插入', ['insert', 'create', 'add', 'put', 'save']],
  ['更新', ['update', 'upsert', 'modify', 'patch', 'set']],
  ['分页', ['page', 'pagination', 'paginator', 'offset', 'limit', 'cursor']],
  ['排序', ['sort', 'order', 'rank', 'compare']],
  ['过滤', ['filter', 'where', 'predicate', 'exclude']],
  ['聚合', ['aggregate', 'group', 'sum', 'count', 'reduce']],
  ['日志', ['log', 'logger', 'logging', 'trace', 'audit']],
  ['监控', ['metric', 'monitor', 'prometheus', 'telemetry', 'stat']],
  ['链路追踪', ['trace', 'tracer', 'span', 'opentelemetry', 'jaeger']],
  ['异常', ['exception', 'error', 'err', 'panic', 'fault']],
  ['报错', ['error', 'err', 'exception', 'fail', 'invalid']],
  ['崩溃', ['crash', 'panic', 'segfault', 'abort', 'fatal']],
  ['阻塞', ['block', 'blocking', 'hang', 'stuck', 'wait']],
  ['异步', ['async', 'future', 'promise', 'callback', 'background']],
  ['回调', ['callback', 'hook', 'listener', 'handler']],
  ['钩子', ['hook', 'lifecycle', 'interceptor', 'callback']],
  ['插件', ['plugin', 'extension', 'addon', 'spi']],
  ['扩展', ['extension', 'extend', 'spi', 'plugin', 'adapter']],
  ['协议', ['protocol', 'http', 'grpc', 'triple', 'dubbo', 'rpc']],
  ['调用', ['invoke', 'invoker', 'call', 'caller', 'rpc', 'client']],
  ['客户端', ['client', 'consumer', 'stub', 'invoker']],
  ['服务端', ['server', 'provider', 'service', 'handler']],
  ['上传', ['upload', 'multipart', 'file', 'stream']],
  ['下载', ['download', 'export', 'stream', 'attachment']],
  ['路径', ['path', 'filepath', 'dir', 'directory', 'resolve']],
  ['递归', ['recursive', 'walk', 'traverse', 'subdirectories']],
  ['忽略', ['ignore', 'exclude', 'skip', 'filter']],
  ['国际化', ['i18n', 'locale', 'translation', 'lang', 'message']],
  ['多语言', ['i18n', 'locale', 'multilingual', 'lang']],
  ['依赖', ['dependency', 'dependencies', 'require', 'import', 'version', 'pom']],
  ['版本', ['version', 'semver', 'upgrade', 'bump', 'release']],
  ['构建', ['build', 'compile', 'bundle', 'target', 'gradle', 'maven']],
  ['渲染', ['render', 'renderer', 'view', 'template', 'dom', 'paint']],
  ['组件', ['component', 'widget', 'element', 'props', 'state']],
  ['弹窗', ['modal', 'dialog', 'popup', 'popover', 'drawer']],
  ['表格', ['table', 'grid', 'column', 'row', 'cell']],
  ['表单', ['form', 'input', 'field', 'submit', 'validation']],
  ['样式', ['style', 'css', 'theme', 'layout', 'class']]
].sort((a, b) => b[0].length - a[0].length);

/**
 * Maps CJK software engineering terms found in `rawText` to canonical lowercase English code tokens.
 * Capped at `maxTerms` so lexicon expansion never swamps explicit program entities.
 */
export function expandCjkSoftwareTerms(rawText, { maxTerms = 24 } = {}) {
  const text = String(rawText || '');
  if (!text || !/[\u4e00-\u9fff]/.test(text)) return [];
  const out = [];
  const seen = new Set();
  for (const [cjk, engList] of CJK_CONCEPT_ENTRIES) {
    if (!text.includes(cjk)) continue;
    for (const eng of engList) {
      const low = eng.toLowerCase();
      if (!seen.has(low)) {
        seen.add(low);
        out.push(low);
        if (out.length >= maxTerms) return out;
      }
    }
  }
  return out;
}
