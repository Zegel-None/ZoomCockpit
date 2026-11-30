// ZoomCockpit v3.0 Hybrid Neuro-Symbolic Architecture Deterministic Contract Tests
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPrecisionContextPack,
  buildTsMonorepoEdges,
  checkLocalModelsStatus,
  closeAllCbmHandles,
  cmdLocate,
  isRankSourceFile,
  isSecondaryNonCoreFile,
  loadRankGraph,
  parseJsoncSafe,
  purifyIssueQuery,
  rankCandidatesRrf,
  rankRepositoryFunctions,
  scoreBodyBm25,
  touchAndPruneCacheDir
} from '../src/index.mjs';

function safeRmTemp(dir) {
  closeAllCbmHandles();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

describe('ZoomCockpit v3.0 Hybrid Neuro-Symbolic Core Upgrades', () => {
  it('strips GitHub Issue template boilerplate & VSCode system telemetry via purifyIssueQuery while keeping stacktraces', () => {
    const noisyIssue = [
      'Autocomplete popup flickers when typing Chinese IME characters in `SuggestWidget`',
      '',
      '### VS Code Version',
      '1.95.2',
      '### OS Version',
      'Windows_NT x64 10.0.22631',
      '### System Info',
      'CPU: AMD Ryzen 7 7840HS (16 x 3793)',
      'GPU Status: 2d_canvas: enabled, webgl2: enabled',
      'Memory (System): 31.28GB (14.12GB free)',
      'A/B Experiments:',
      'vsliv368:30146709',
      'vsreu685:30147344',
      '### Steps to Reproduce',
      '1. Open editor and trigger `triggerCharacter` in `src/vs/editor/contrib/suggest/browser/suggestController.ts`',
      'Error: Invalid composition range',
      '    at SuggestController.triggerSuggest (src/vs/editor/contrib/suggest/browser/suggestController.ts:142:15)'
    ].join('\n');

    const purified = purifyIssueQuery(noisyIssue);
    expect(purified).toContain('SuggestWidget');
    expect(purified).toContain('suggestController.ts');
    expect(purified).toContain('triggerSuggest');
    expect(purified).not.toContain('vsliv368');
    expect(purified).not.toContain('31.28GB');
    expect(purified).not.toContain('webgl2');
  });

  it('supports modern framework & IDL extensions while excluding test files and demoting secondary non-core directories', () => {
    expect(isRankSourceFile('packages/svelte/src/compiler/compile.js')).toBe(true);
    expect(isRankSourceFile('src/routes/CheckoutForm.svelte')).toBe(true);
    expect(isRankSourceFile('src/components/OrderTable.vue')).toBe(true);
    expect(isRankSourceFile('protos/billing/invoice.proto')).toBe(true);
    expect(isRankSourceFile('cython/fast_matrix.pyx')).toBe(true);

    expect(isRankSourceFile('django/contrib/auth/tests.py')).toBe(false);
    expect(isRankSourceFile('testsrc/org/mozilla/javascript/ParserTest.java')).toBe(false);
    expect(isRankSourceFile('src/main/java/TestHelper.java')).toBe(false);

    expect(isSecondaryNonCoreFile('docs/tutorial/getting-started.ts')).toBe(true);
    expect(isSecondaryNonCoreFile('examples/basic-autocomplete/App.tsx')).toBe(true);
    expect(isSecondaryNonCoreFile('django/contrib/auth/migrations/0001_initial.py')).toBe(true);
    expect(isSecondaryNonCoreFile('src/core/autocomplete.ts')).toBe(false);

    const tmp = mkdtempSync(join(tmpdir(), 'zc-v3-tier-'));
    try {
      mkdirSync(join(tmp, 'examples'), { recursive: true });
      mkdirSync(join(tmp, 'src'), { recursive: true });
      // Give examples slightly higher raw term density than core src to verify structural core-first tiering
      writeFileSync(join(tmp, 'examples', 'demo_widget.ts'), 'export function renderSuggestPopup() { return renderSuggestPopup(); }\n');
      writeFileSync(join(tmp, 'src', 'suggest_widget.ts'), 'export class SuggestWidget {\n  renderSuggestPopup(items) { return items.length; }\n}\n');

      const files = ['examples/demo_widget.ts', 'src/suggest_widget.ts'];
      const resDefault = scoreBodyBm25(tmp, 'renderSuggestPopup SuggestWidget', files);
      expect(resDefault.ranked[0].file).toBe('src/suggest_widget.ts');
      expect(resDefault.ranked[1].file).toBe('examples/demo_widget.ts');
    } finally {
      safeRmTemp(tmp);
    }
  });

  it('parses JSONC tsconfig paths, workspace packages, and penetrates 1-hop index.ts barrels in buildTsMonorepoEdges', () => {
    const parsed = parseJsoncSafe(`{
      // Base monorepo config with comments and trailing commas
      "compilerOptions": {
        "baseUrl": "./src",
        "paths": {
          "@/*": ["app/*"],
        },
      },
    }`);
    expect(parsed?.compilerOptions?.baseUrl).toBe('./src');
    expect(parsed?.compilerOptions?.paths?.['@/*']).toEqual(['app/*']);

    const tmp = mkdtempSync(join(tmpdir(), 'zc-v3-mono-'));
    try {
      mkdirSync(join(tmp, 'src', 'app'), { recursive: true });
      mkdirSync(join(tmp, 'packages', 'ui-kit', 'src'), { recursive: true });

      writeFileSync(join(tmp, 'tsconfig.json'), JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { '@app/*': ['src/app/*'] }
        }
      }, null, 2));
      writeFileSync(join(tmp, 'packages', 'ui-kit', 'package.json'), JSON.stringify({
        name: '@acme/ui-kit',
        source: './src/index.ts'
      }));
      // Barrel file re-exporting concrete implementation
      writeFileSync(join(tmp, 'packages', 'ui-kit', 'src', 'index.ts'), "export { PopoverAnchor } from './PopoverAnchor';\n");
      writeFileSync(join(tmp, 'packages', 'ui-kit', 'src', 'PopoverAnchor.ts'), 'export class PopoverAnchor { computeBounds() { return 42; } }\n');
      writeFileSync(join(tmp, 'src', 'app', 'theme.ts'), 'export const DEFAULT_THEME = "light";\n');
      writeFileSync(
        join(tmp, 'src', 'app', 'screen.ts'),
        "import { DEFAULT_THEME } from '@app/theme';\nimport { PopoverAnchor } from '@acme/ui-kit';\nexport function mount() { return [DEFAULT_THEME, new PopoverAnchor()]; }\n"
      );

      const files = [
        'packages/ui-kit/src/PopoverAnchor.ts',
        'packages/ui-kit/src/index.ts',
        'src/app/screen.ts',
        'src/app/theme.ts'
      ];
      const idx = new Map(files.map((f, i) => [f, i]));
      const edges = buildTsMonorepoEdges(tmp, files, idx);
      const screenIdx = idx.get('src/app/screen.ts');
      const themeIdx = idx.get('src/app/theme.ts');
      const concreteIdx = idx.get('packages/ui-kit/src/PopoverAnchor.ts');

      expect(edges.some((e) => e.u === screenIdx && e.v === themeIdx)).toBe(true);
      // Barrel penetration: screen.ts -> @acme/ui-kit (index.ts) -> PopoverAnchor.ts
      expect(edges.some((e) => e.u === screenIdx && e.v === concreteIdx)).toBe(true);
    } finally {
      safeRmTemp(tmp);
    }
  });

  it('propagates intra-file CALLS and cross-file INHERITS in Symbol-PPR and globally calibrates rankRepositoryFunctions', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'zc-v3-symppr-'));
    const db = new DatabaseSync(':memory:');
    try {
      mkdirSync(join(tmp, 'orm'), { recursive: true });
      writeFileSync(
        join(tmp, 'orm', 'base.py'),
        'class BaseQuery:\n    def resolve_compiler_connection(self):\n        return True\n'
      );
      writeFileSync(
        join(tmp, 'orm', 'queryset.py'),
        [
          'from .base import BaseQuery',
          'class QuerySet(BaseQuery):',
          '    def bulk_create(self, objs):',
          '        return self._batched_insert(objs)',
          '    def _batched_insert(self, objs):',
          '        return len(objs)'
        ].join('\n') + '\n'
      );

      db.exec(`
        CREATE TABLE nodes (
          id INTEGER PRIMARY KEY,
          project TEXT,
          label TEXT,
          name TEXT,
          qualified_name TEXT,
          file_path TEXT,
          start_line INTEGER,
          end_line INTEGER,
          properties TEXT
        );
        CREATE TABLE edges (
          id INTEGER PRIMARY KEY,
          project TEXT,
          source_id INTEGER,
          target_id INTEGER,
          type TEXT,
          properties TEXT
        );
      `);
      const insNode = db.prepare('INSERT INTO nodes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      insNode.run(1, 'p', 'File', 'base.py', 'orm/base.py', 'orm/base.py', 1, 3, '{}');
      insNode.run(2, 'p', 'File', 'queryset.py', 'orm/queryset.py', 'orm/queryset.py', 1, 6, '{}');
      insNode.run(3, 'p', 'Class', 'BaseQuery', 'orm.base.BaseQuery', 'orm/base.py', 1, 3, '{"is_exported":true}');
      insNode.run(4, 'p', 'Method', 'resolve_compiler_connection', 'orm.base.BaseQuery.resolve_compiler_connection', 'orm/base.py', 2, 3, '{"is_exported":true}');
      insNode.run(5, 'p', 'Class', 'QuerySet', 'orm.queryset.QuerySet', 'orm/queryset.py', 2, 6, '{"is_exported":true}');
      insNode.run(6, 'p', 'Method', 'bulk_create', 'orm.queryset.QuerySet.bulk_create', 'orm/queryset.py', 3, 4, '{"is_exported":true}');
      insNode.run(7, 'p', 'Method', '_batched_insert', 'orm.queryset.QuerySet._batched_insert', 'orm/queryset.py', 5, 6, '{"is_exported":false}');

      const insEdge = db.prepare('INSERT INTO edges VALUES (?, ?, ?, ?, ?, ?)');
      // Cross-file INHERITS: QuerySet -> BaseQuery
      insEdge.run(1, 'p', 5, 3, 'INHERITS', '{}');
      // Intra-file CALLS: bulk_create -> _batched_insert
      insEdge.run(2, 'p', 6, 7, 'CALLS', '{}');

      const handle = { db, project: 'p', root: tmp, fp: 'fp-v3' };
      const graph = loadRankGraph(tmp, { handle });
      const rrf = rankCandidatesRrf(graph, {
        lexicalRanked: [{ file: 'orm/queryset.py', score: 10, rawScore: 10 }],
        k: 5
      });
      // Cross-file INHERITS brings orm/base.py into ranked collaborators
      expect(rrf.topSlice.map((x) => x.file)).toEqual(['orm/queryset.py', 'orm/base.py']);

      // Intra-file CALLS gives _batched_insert positive Symbol-PPR inside orm/queryset.py
      const qSyms = rrf.pprSymbolsByFile.get('orm/queryset.py') || [];
      expect(qSyms.some((s) => s.name === '_batched_insert' && s.ppr > 0)).toBe(true);

      const funcs = rankRepositoryFunctions(tmp, 'QuerySet bulk_create objs', ['orm/queryset.py', 'orm/base.py'], {
        handle,
        graph,
        pprSymbolsByFile: rrf.pprSymbolsByFile,
        limit: 5
      });
      expect(funcs[0]).toBe('orm/queryset.py:QuerySet.bulk_create');
      expect(funcs).toContain('orm/queryset.py:QuerySet._batched_insert');
    } finally {
      db.close();
      safeRmTemp(tmp);
    }
  });

  it('prevents same-basename clone stampedes (e.g. 8x apps.py) from crowding out distinct implementation modules', () => {
    const cloneItems = Array.from({ length: 6 }, (_, i) => ({
      file: `django/contrib/mod${i}/apps.py`,
      score: 10 - i * 0.1,
      rawScore: 10 - i * 0.1
    }));
    const lexicalRanked = [
      ...cloneItems,
      { file: 'django/db/models/sql/compiler.py', score: 8.5, rawScore: 8.5 },
      { file: 'django/db/models/query.py', score: 8.2, rawScore: 8.2 },
      { file: 'django/forms/boundfield.py', score: 8.0, rawScore: 8.0 }
    ];
    const files = lexicalRanked.map((x) => x.file);
    const graph = {
      files,
      idx: new Map(files.map((f, i) => [f, i])),
      out: files.map(() => new Map()),
      viaSources: new Map()
    };
    const res = rankCandidatesRrf(graph, { lexicalRanked, k: 5 });
    const top5 = res.topSlice.map((x) => x.file);
    const appsInTop5 = top5.filter((f) => f.endsWith('/apps.py'));
    expect(appsInTop5.length).toBeLessThanOrEqual(2);
    expect(top5).toContain('django/db/models/sql/compiler.py');
    expect(top5).toContain('django/db/models/query.py');
  });

  it('lifts 1-hop coupled companions into top results without ever dethroning Anchor #1/#2', () => {
    const files = Array.from({ length: 14 }, (_, i) => `services/mod_${i}.ts`);
    files[0] = 'services/checkout/pricing-rules.ts';
    files[1] = 'services/checkout/order-orchestrator.ts';
    files[2] = 'workers/billing/double_entry_book.py';
    files[3] = 'services/checkout/outbox-relay.ts';
    const idx = new Map(files.map((f, i) => [f, i]));
    const out = files.map(() => new Map());
    const viaSources = new Map();
    // Anchor #2 (order-orchestrator.ts) strongly calls double_entry_book.py and outbox-relay.ts
    out[1].set(2, 0.55);
    out[1].set(3, 0.45);
    viaSources.set(2, new Map([[1, { type: 'CALLS', forward: { type: 'CALLS' } }]]));
    viaSources.set(3, new Map([[1, { type: 'CALLS', forward: { type: 'CALLS' } }]]));
    const graph = { files, idx, out, viaSources };

    const lexicalRanked = [
      { file: 'services/checkout/pricing-rules.ts', score: 18, rawScore: 18 },
      { file: 'services/checkout/order-orchestrator.ts', score: 12, rawScore: 12 },
      { file: 'services/mod_4.ts', score: 5, rawScore: 5 },
      { file: 'services/mod_5.ts', score: 4.8, rawScore: 4.8 },
      { file: 'services/mod_6.ts', score: 4.5, rawScore: 4.5 },
      { file: 'workers/billing/double_entry_book.py', score: 4.2, rawScore: 4.2 }
    ];
    const res = rankCandidatesRrf(graph, { lexicalRanked, k: 6 });
    expect(res.topSlice[0].file).toBe('services/checkout/pricing-rules.ts');
    expect(res.topSlice[1].file).toBe('services/checkout/order-orchestrator.ts');
    expect(res.topSlice.slice(0, 5).map((x) => x.file)).toContain('workers/billing/double_entry_book.py');
    expect(res.topSlice.slice(0, 5).map((x) => x.file)).toContain('services/checkout/outbox-relay.ts');
  });

  it('builds precision AST contextPack with unabridged target method body + imports + folded sibling coordinates', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'zc-v3-pack-'));
    try {
      mkdirSync(join(tmp, 'src'), { recursive: true });
      const filler = Array.from({ length: 45 }, (_, i) => `  unrelatedHelper${i}() {\n    return ${i};\n  }`).join('\n');
      const code = [
        "import { Decimal } from './decimal';",
        "import { TaxRate } from './rates';",
        '',
        'export class TaxEngine {',
        '  private readonly precision = 4;',
        filler,
        '  computeWithholdingRebate(subtotal, voucherCode) {',
        '    if (voucherCode === "VIP20") {',
        '      return Math.round(subtotal * 0.8);',
        '    }',
        '    return subtotal;',
        '  }',
        '}'
      ].join('\n');
      writeFileSync(join(tmp, 'src', 'tax-engine.ts'), code);

      const pack = buildPrecisionContextPack(
        tmp,
        'VIP20 computeWithholdingRebate subtotal',
        [{ file: 'src/tax-engine.ts', score: 0.05 }],
        { handle: null, tokenBudget: 3200 }
      );
      expect(pack).not.toBeNull();
      expect(pack.text).toContain("import { Decimal } from './decimal';");
      expect(pack.text).toContain('computeWithholdingRebate(subtotal, voucherCode)');
      expect(pack.text).toContain('Math.round(subtotal * 0.8)');
      expect(pack.text).toContain('Folded Unrelated Sibling Symbols');

      // Also verify --context-pack integration via cmdLocate in fallback/compact mode
      const prevCbm = process.env.COCKPIT_CBM_BIN;
      try {
        process.env.COCKPIT_CBM_BIN = 'disabled';
        const loc = cmdLocate(tmp, {
          query: 'VIP20 computeWithholdingRebate',
          compact: true,
          contextPack: true,
          k: 3
        });
        expect(loc.exitCode).toBe(0);
        const parsed = JSON.parse(loc.stdout);
        expect(parsed.results[0].file).toBe('src/tax-engine.ts');
        expect(parsed.contextPack?.text).toContain('computeWithholdingRebate');
      } finally {
        if (prevCbm === undefined) delete process.env.COCKPIT_CBM_BIN;
        else process.env.COCKPIT_CBM_BIN = prevCbm;
      }
    } finally {
      safeRmTemp(tmp);
    }
  });

  it('enforces bounded LRU disk cache eviction via touchAndPruneCacheDir and strict offline status check', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'zc-v3-lru-'));
    try {
      for (let i = 0; i < 5; i++) {
        const base = join(tmp, `fts-slot${i}.db`);
        writeFileSync(base, Buffer.alloc(2048, i + 1));
        writeFileSync(`${base}-wal`, Buffer.alloc(512, i + 1));
        const t = new Date(Date.now() - (10 - i) * 60_000);
        utimesSync(base, t, t);
      }
      const res = touchAndPruneCacheDir(tmp, { maxEntries: 2, maxBytes: 1024 * 1024 });
      expect(res.removed).toBe(3);

      const modelCheck = checkLocalModelsStatus(join(tmp, 'empty-models'));
      expect(modelCheck.ready).toBe(false);
      expect(modelCheck.staticEmbed.ready).toBe(false);
      expect(modelCheck.crossReranker.ready).toBe(false);
    } finally {
      safeRmTemp(tmp);
    }
  });
});
