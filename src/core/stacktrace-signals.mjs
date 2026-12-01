// Multi-language stack frame & structured path signal parser (following MIT errwischt/stacktrace-parser grammar, zero external deps)

const VENDOR_OR_STDLIB_RE = /(?:^|\/)(?:site-packages|dist-packages|node_modules|vendor|usr\/lib|usr\/local\/lib|lib\/python\d|rustc\/|cargo\/registry|go\/pkg\/mod|internal\/modules|internal\/process)(?:\/|$)|^<(?:anonymous|frozen|eval|internal|native)/i;

const CODE_EXT_SET = new Set([
  'py', 'pyi', 'pyx', 'pxd', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'mts', 'cts',
  'svelte', 'vue', 'astro', 'go', 'rs', 'java', 'kt', 'kts', 'rb', 'php', 'cs',
  'c', 'cc', 'cpp', 'cxx', 'h', 'hpp', 'swift', 'scala', 'proto', 'graphql', 'gql', 'sql', 'sh', 'bash', 'cmake'
]);

const GENERIC_BASENAMES = new Set([
  '__init__.py', 'index.js', 'index.ts', 'index.mjs', 'index.cjs', 'index.tsx',
  'main.py', 'main.go', 'main.rs', 'main.ts', 'main.js', 'mod.rs', 'lib.rs',
  'setup.py', 'conftest.py', 'utils.py', 'util.py', 'types.ts', 'types.py',
  'common.py', 'helpers.py', 'base.py', 'init.py', 'app.py', 'apps.py', 'config.py'
]);

const TEST_FILE_RE = /(?:^|\/)(?:tests?|testsrc|__tests__|specs?)(?:\/|$)|\.(?:test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$|(^|\/)tests\.py$|_test\.(?:py|go|rs|rb|php)$|(?:^|\/)Test[^/]*\.(?:java|kt|scala)$|Tests?\.(?:java|kt|scala|cs|swift|ts|js)$/i;

const CONTAINER_PREFIXES = [
  'testbed/', 'workspace/', 'workspaces/', 'app/', 'usr/src/app/', 'opt/app/', 'src/app/', 'code/', 'repo/'
];

export function normalizeStackFilePath(rawPath) {
  let p = String(rawPath || '').trim();
  if (!p) return '';
  p = p.replace(/^file:\/\/+/i, '').replace(/\\/g, '/');
  p = p.replace(/^[A-Za-z]:\//, '').replace(/^\/+/, '').replace(/^\.\//, '');
  if (/^[ab]\//.test(p) && p.indexOf('/', 2) > 0) p = p.slice(2);
  if (!p || p.includes('..') || VENDOR_OR_STDLIB_RE.test(p)) return '';
  for (const prefix of CONTAINER_PREFIXES) {
    if (p.toLowerCase().startsWith(prefix) && p.length > prefix.length + 3) {
      p = p.slice(prefix.length);
      break;
    }
  }
  return p;
}

function cleanMethodName(rawMethod) {
  const m = String(rawMethod || '').trim();
  if (!m || m === '<module>' || m === '<anonymous>' || m === 'Object.<anonymous>') return '';
  const stripped = m
    .replace(/^async\s+/, '')
    .replace(/\([^)]*\)$/, '')
    .replace(/\[as [^\]]+\]$/, '')
    .trim();
  const parts = stripped.split(/(?:\.|::|->|\\|\/)/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1].replace(/[^A-Za-z0-9_$]/g, '') : '';
}

function hasValidCodeExtension(filePath) {
  const dot = filePath.lastIndexOf('.');
  if (dot <= 0) return false;
  return CODE_EXT_SET.has(filePath.slice(dot + 1).toLowerCase());
}

/**
 * Parses multi-language stack frames (Python, V8/Node/SpiderMonkey JS/TS, Go, Rust, JVM Java/Kotlin/Scala, Ruby, C/C++ GDB/ASan, PHP)
 * using the frame grammar families from MIT `errwischt/stacktrace-parser`.
 */
export function parseMultiLangStackFrames(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const frames = [];
  const seenKey = new Set();
  let pendingGoFunc = '';

  const pushFrame = (rawFile, lineNum, rawMethod, lang) => {
    const file = normalizeStackFilePath(rawFile);
    if (!file || !hasValidCodeExtension(file)) return;
    const line = Number.isFinite(Number(lineNum)) && Number(lineNum) > 0 ? Math.floor(Number(lineNum)) : 0;
    const methodName = cleanMethodName(rawMethod);
    const key = `${file.toLowerCase()}:${line}:${methodName.toLowerCase()}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    frames.push({ file, filePath: file, lowerFile: file.toLowerCase(), line, methodName, lang });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.length > 600) continue;

    // 1. Python: File "path/to/mod.py", line 42, in func_name
    const py = line.match(/^\s*File\s+"([^"]+)"(?:,\s*line\s+(\d+))?(?:,\s*in\s+([^\s,]+))?/);
    if (py) {
      pushFrame(py[1], py[2], py[3], 'python');
      pendingGoFunc = '';
      continue;
    }

    // 2. JVM (Java / Kotlin / Scala): at com.pkg.ClassName.methodName(ClassName.kt:73)
    const jvm = line.match(/^\s*at\s+([A-Za-z0-9_$.]+)\.([A-Za-z0-9_$<>]+)\(([A-Za-z0-9_$-]+\.(?:java|kt|kts|scala)):(\d+)\)/);
    if (jvm) {
      const fqClass = jvm[1];
      const method = jvm[2] === '<init>' ? fqClass.split('.').pop() : jvm[2];
      const fileName = jvm[3];
      if (!/^(?:java|javax|jdk|sun|kotlin|kotlinx|scala|org\.junit|org\.testng)\./.test(fqClass)) {
        const pkgParts = fqClass.split('.');
        pkgParts.pop(); // drop class name, replace with actual source fileName
        const reconstructed = pkgParts.length > 0 ? `${pkgParts.join('/')}/${fileName}` : fileName;
        pushFrame(reconstructed, jvm[4], method, 'jvm');
      }
      pendingGoFunc = '';
      continue;
    }

    // 3. Node / V8 / Chrome: at [async] [Method] (path/file.ts:42:13) OR at path/file.ts:42:13
    const v8Paren = line.match(/^\s*at\s+(?:async\s+)?([^\n(]+?)\s+\(([^)]+?):(\d+)(?::\d+)?\)\s*$/);
    if (v8Paren) {
      pushFrame(v8Paren[2], v8Paren[3], v8Paren[1], 'v8');
      pendingGoFunc = '';
      continue;
    }
    const v8Bare = line.match(/^\s*at\s+(?:async\s+)?([^\s():]+?\.[A-Za-z0-9]{1,8}):(\d+)(?::\d+)?\s*$/);
    if (v8Bare) {
      pushFrame(v8Bare[1], v8Bare[2], '', 'v8');
      pendingGoFunc = '';
      continue;
    }

    // 4. SpiderMonkey / JavaScriptCore: methodName@path/to/file.js:42:13
    const gecko = line.match(/^\s*([A-Za-z0-9_$.<>/*]+)?@([^\s:@]+\.(?:js|mjs|cjs|ts|tsx|jsx)):(\d+)(?::\d+)?\s*$/);
    if (gecko) {
      pushFrame(gecko[2], gecko[3], gecko[1], 'gecko');
      pendingGoFunc = '';
      continue;
    }

    // 5. Rust panic & backtrace: panicked at src/lib.rs:42:9 or panicked at 'msg', src/lib.rs:42:9
    const rustPanic = line.match(/panicked at (?:['"][^'"]*['"],\s*)?([^\s:'"]+\.rs):(\d+)(?::\d+)?/);
    if (rustPanic) {
      pushFrame(rustPanic[1], rustPanic[2], '', 'rust');
      pendingGoFunc = '';
      continue;
    }

    // 6. Go goroutine two-line stack: pkg/sub.Func(...) followed by \t/path/to/file.go:88 +0x...
    const goFile = line.match(/^\s+([^\s:]+\.go):(\d+)(?:\s+\+0x[0-9a-fA-F]+)?\s*$/);
    if (goFile) {
      pushFrame(goFile[1], goFile[2], pendingGoFunc, 'go');
      pendingGoFunc = '';
      continue;
    }
    const goCall = line.match(/^([A-Za-z0-9_./-]+\.[A-Za-z0-9_*().]+)\([^)]*\)\s*$/);
    if (goCall) {
      pendingGoFunc = goCall[1];
      continue;
    }
    pendingGoFunc = '';

    // 7. Ruby: from app/services/billing.rb:51:in `charge'
    const ruby = line.match(/^\s*(?:from\s+)?([^\s:`']+\.rb):(\d+):in\s+[`']([^`']+)[`']/);
    if (ruby) {
      pushFrame(ruby[1], ruby[2], ruby[3], 'ruby');
      continue;
    }

    // 8. C / C++ GDB / ASan / LLDB: #0 0x... in func_name (...) at src/parser.cpp:192
    const gdb = line.match(/^\s*#\d+\s+(?:0x[0-9a-fA-F]+\s+in\s+)?([A-Za-z0-9_:~<>]+)\s*(?:\([^)]*\))?\s+(?:at|from)\s+([^\s:]+\.(?:c|cc|cpp|cxx|h|hpp)):(\d+)/);
    if (gdb) {
      pushFrame(gdb[2], gdb[3], gdb[1], 'cpp');
      continue;
    }

    // 9. PHP: #0 /app/src/Kernel.php(142): Class->method()
    const php = line.match(/^\s*#\d+\s+([^\s(]+\.php)\((\d+)\):\s*([^\s(]+)?/);
    if (php) {
      pushFrame(php[1], php[2], php[3], 'php');
      continue;
    }

    // 10. Compiler / diagnostic file:line[:col] (Go, Rust, C/C++, TS, Python, Svelte, Vue)
    for (const m of line.matchAll(/(?:^|[\s"'`(])([A-Za-z0-9_./\\-]+\.(?:py|pyi|pyx|js|mjs|cjs|ts|tsx|jsx|svelte|vue|astro|go|rs|java|kt|scala|rb|php|cs|c|cc|cpp|h|hpp)):(\d+)(?::\d+)?/g)) {
      pushFrame(m[1], m[2], '', 'diagnostic');
    }
  }

  return frames;
}

const MANIFEST_AND_CONFIG_EXT_SET = new Set([
  ...CODE_EXT_SET,
  'toml', 'yaml', 'yml', 'json', 'xml', 'gradle', 'properties', 'ini', 'cfg', 'conf',
  'md', 'rst', 'css', 'scss', 'less', 'html', 'glsl', 'wgsl', 'mk'
]);

const EXACT_MANIFEST_BASENAMES = new Set([
  'pyproject.toml', 'cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'settings.gradle', 'settings.gradle.kts', 'cmakelists.txt', 'makefile', 'dockerfile',
  'package.json', 'tsconfig.json', 'tsconfig.base.json', 'jsconfig.json',
  'requirements.txt', 'setup.cfg', 'tox.ini'
]);

export function extractExplicitPathsAndBasenames(rawText) {
  const raw = String(rawText || '');
  const explicitPaths = new Set();
  const basenames = new Set();

  for (const m of raw.matchAll(/(?:^|[\s"'`(\[=:,])((?:[A-Za-z0-9_.-]+\/)+([A-Za-z0-9_.-]+))(?=[\s"'`)\],:;]|$)/g)) {
    const idx = m.index ?? 0;
    const prefix = raw.slice(Math.max(0, idx - 8), idx + 2);
    if (/https?:\/\/?$/i.test(prefix)) continue;
    const fileBase = m[2].toLowerCase();
    const dot = fileBase.lastIndexOf('.');
    const ext = dot > 0 ? fileBase.slice(dot + 1) : '';
    if (!MANIFEST_AND_CONFIG_EXT_SET.has(ext) && !EXACT_MANIFEST_BASENAMES.has(fileBase)) continue;
    const norm = normalizeStackFilePath(m[1]);
    if (norm) explicitPaths.add(norm.toLowerCase());
  }

  for (const m of raw.matchAll(/\b([A-Za-z0-9_.-]+\.([A-Za-z0-9]{1,10}))\b/g)) {
    const base = m[1].toLowerCase();
    const ext = m[2].toLowerCase();
    if (!MANIFEST_AND_CONFIG_EXT_SET.has(ext) && !EXACT_MANIFEST_BASENAMES.has(base)) continue;
    if (EXACT_MANIFEST_BASENAMES.has(base) || (!GENERIC_BASENAMES.has(base) && base.length >= 5)) {
      basenames.add(base);
    }
  }

  for (const m of raw.matchAll(/(?:^|[\s"'`(/])(Dockerfile|Makefile|CMakeLists\.txt)(?=[\s"'`).,:;]|$)/g)) {
    basenames.add(m[1].toLowerCase());
  }

  return {
    explicitPaths: [...explicitPaths],
    basenames: [...basenames]
  };
}

function matchesSuffixBoundary(candidateLower, targetLower) {
  if (!targetLower) return false;
  if (candidateLower === targetLower) return true;
  if (candidateLower.endsWith(`/${targetLower}`)) return true;
  // Handle container/monorepo prefixes remaining on targetLower when targetLower has >= 2 segments
  if (targetLower.includes('/') && targetLower.endsWith(`/${candidateLower}`)) return true;
  return false;
}

/**
 * Produces a parameter-free deterministic rank list over repository candidate files
 * that match explicit paths, stack frames, or specific basenames (zero magic score bonuses).
 * Tier order:
 *   Tier 1: Explicit path match
 *   Tier 2: Stack frame path match (ordered by inner-most / most specific stack frame)
 *   Tier 3: Non-generic basename match
 * Within each tier, production files precede test files unless intent === 'test'.
 */
export function rankStructuredPathChannel(files, signals, { intent = 'explore' } = {}) {
  if (!signals || !Array.isArray(files) || files.length === 0) return [];
  const explicitPaths = signals.explicitPaths || [];
  const stackFiles = signals.stackFiles || [];
  const basenames = signals.basenames || [];
  if (explicitPaths.length === 0 && stackFiles.length === 0 && basenames.length === 0) return [];

  const basenameSet = new Set(basenames);
  const hits = [];

  for (const file of files) {
    const lower = String(file || '').toLowerCase();
    const isTest = TEST_FILE_RE.test(lower);
    const testOrder = intent === 'test' ? 0 : (isTest ? 1 : 0);

    let tier = 0;
    let subOrder = 0;

    const expIdx = explicitPaths.findIndex((p) => matchesSuffixBoundary(lower, p));
    if (expIdx >= 0) {
      tier = 1;
      subOrder = expIdx;
    } else {
      // In Python tracebacks the deepest (last) frame is closest to the crash; in V8/JVM/Rust/Go the first frame is deepest.
      const sfIdx = stackFiles.findIndex((p) => matchesSuffixBoundary(lower, p));
      if (sfIdx >= 0) {
        tier = 2;
        subOrder = signals.stackInnermostLast ? (stackFiles.length - 1 - sfIdx) : sfIdx;
      } else {
        const slash = lower.lastIndexOf('/');
        const base = slash >= 0 ? lower.slice(slash + 1) : lower;
        if (basenameSet.has(base)) {
          tier = 3;
          subOrder = basenames.indexOf(base);
        }
      }
    }

    if (tier > 0) {
      hits.push({ file, tier, testOrder, subOrder });
    }
  }

  hits.sort((a, b) => (
    a.tier - b.tier
    || a.testOrder - b.testOrder
    || a.subOrder - b.subOrder
    || a.file.localeCompare(b.file)
  ));

  return hits.map((h, i) => ({
    file: h.file,
    rank: i + 1,
    tier: h.tier
  }));
}
