// Build `@naucto/engine` as the package the Naucto MCP (Naucto/Naucto-AI) installs from GitHub
// Packages: it is the engine's only consumer outside this repository. The Backend never runs the
// engine and keeps game documents as opaque blobs; the app reads the TypeScript source through the
// workspace, so the published shape lives in dist/, with a manifest of its own.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const ENTRIES = ['index', 'headless', 'sound', 'runtime', 'inspection'];
// Installed beside the package, not inside it: a consumer that passes Y documents in must share
// the engine's Yjs, and the rest are libraries it may already hold.
const DEPENDENCIES = ['yjs', 'luaparse', 'diff'];
// The reference a tool reads is the one the site shows, built from the same engine.
const docsIndex = resolve(root, '../../apps/web/public/docs/index.json');
if (!existsSync(docsIndex)) {
  throw new Error('Build the reference first: npm run docs:build');
}
// A pull request's CI checks out a merge commit that exists nowhere else: it names the head instead.
const source =
  process.env.ENGINE_SOURCE_COMMIT ||
  execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
rmSync(resolve(root, 'dist'), { recursive: true, force: true });
// fengari ships inside the package, as patch-package left it in node_modules, so a consumer never
// installs the unpatched copy. The patch reaches fengari's Node modules through `nodeRequire`, an
// `eval('require')` browser bundlers cannot follow; here they are plain requires again so they
// bundle. `readline-sync`, the terminal prompt of `debug.debug`, reaches for the host's internals
// as it loads: it is replaced by one that answers nothing.
const fengariForNode = {
  name: 'fengari-for-node',
  setup(builder) {
    builder.onResolve({ filter: /^readline-sync$/ }, () => ({
      path: 'readline-sync',
      namespace: 'no-terminal',
    }));
    builder.onLoad({ filter: /.*/, namespace: 'no-terminal' }, () => ({
      contents: `module.exports = { setDefaultOptions() {}, prompt: () => 'cont' };`,
      loader: 'js',
    }));
    builder.onLoad({ filter: /[\\/]fengari[\\/]src[\\/].*\.js$/ }, async ({ path }) => ({
      contents: (await readFile(path, 'utf8'))
        .replace(/^const nodeRequire = .*$/m, '')
        .replaceAll('nodeRequire(', 'require('),
      loader: 'js',
    }));
  },
};
for (const [format, extension] of [
  ['esm', 'js'],
  ['cjs', 'cjs'],
]) {
  await build({
    absWorkingDir: root,
    entryPoints: ENTRIES.map((name) => `src/${name}.ts`),
    outdir: 'dist',
    bundle: true,
    platform: 'node',
    target: 'node22',
    format,
    outExtension: { '.js': `.${extension}` },
    external: DEPENDENCIES.flatMap((name) => [name, `${name}/*`]),
    plugins: [fengariForNode],
    // fengari is CommonJS: its requires of Node's modules need a `require` in an ES module too.
    banner:
      format === 'esm'
        ? {
            js: `import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);`,
          }
        : {},
  });
}
// The browser uses exactly the same engine, shaders and synth processor as the editor.
// Give the worklet a synchronous port so offline callers can advance it on the game clock.
const worklet = await build({
  absWorkingDir: root,
  entryPoints: ['src/sound/worklet/synth.worklet.ts'],
  bundle: true,
  format: 'iife',
  write: false,
});
await build({
  absWorkingDir: root,
  stdin: {
    resolveDir: resolve(root, 'src'),
    contents: `
      export { openState, bytesToBase64 } from './game/state';
      export { SCREEN_WIDTH, SCREEN_HEIGHT } from './game/keys';
      export { WebGL2Backend } from './gfx/WebGL2Backend';
      export { STEP_MS } from './loop/GameLoop';
      export { netPermissionsOf } from './net/rules';
      // The preview page builds Naucto.Engine with its inspection, which the derived engine takes.
      export { InspectedEngine as Engine } from './inspection/InspectedEngine';
      export { heldInput } from './runtime/headless';
      export { SoundEngine } from './sound/SoundEngine';
      export function createProcessor(sampleRate, port) {
        let Processor;
        class AudioWorkletProcessor { constructor() { this.port = port; } }
        const registerProcessor = (_, ctor) => { Processor = ctor; };
        ${worklet.outputFiles[0].text}
        return new Processor();
      }
    `,
  },
  bundle: true,
  minify: true,
  platform: 'browser',
  external: ['fs', 'path', 'child_process', 'os', 'crypto'],
  globalName: 'Naucto',
  format: 'iife',
  outfile: 'dist/inspection.browser.js',
});
execFileSync('tsc', ['-p', 'tsconfig.package.json'], { cwd: root, stdio: 'inherit' });
// The reference as text: what a page says and what each function takes, without the site's markup.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const plain = (html) =>
  String(html ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name])
    .trim();
const { pages, manifest: reference } = JSON.parse(readFileSync(docsIndex, 'utf8'));
const docs = {
  entries: Object.values(reference.index).map((entry) => ({
    name: entry.name,
    kind: entry.kind,
    signature: entry.signature,
    summary: plain(entry.summary),
    description: plain(entry.descriptionHtml),
    params: (entry.params ?? []).map(({ name, type, optional, description }) => ({
      name,
      type,
      optional,
      description: plain(description),
    })),
    returns: entry.returnType ?? null,
    examples: (entry.examples ?? []).map((example) => example.code),
  })),
  pages: pages.map(({ slug, title, description, sections }) => ({
    slug,
    title,
    description: description ?? '',
    sections: (sections ?? []).map((section) => ({ title: section.title, text: section.text })),
  })),
};
const literal = JSON.stringify(docs);
writeFileSync(resolve(root, 'dist/docs.js'), `export const DOCS = ${literal};\n`);
writeFileSync(resolve(root, 'dist/docs.cjs'), `exports.DOCS = ${literal};\n`);
writeFileSync(
  resolve(root, 'dist/types/docs.d.ts'),
  `export interface DocEntry {
  name: string;
  kind: string;
  signature: string;
  summary: string;
  description: string;
  params: { name: string; type: string; optional: boolean; description: string }[];
  returns: string | null;
  examples: string[];
}
export interface DocPage {
  slug: string;
  title: string;
  description: string;
  sections: { title: string; text: string }[];
}
export declare const DOCS: { entries: DocEntry[]; pages: DocPage[] };
`,
);
// Both module systems must work without any browser globals.
for (const entry of ENTRIES) {
  execFileSync(
    process.execPath,
    ['--input-type=module', '-e', `await import('./dist/${entry}.js')`],
    { cwd: root, stdio: 'inherit' },
  );
  execFileSync(process.execPath, ['-e', `require('./dist/${entry}.cjs')`], {
    cwd: root,
    stdio: 'inherit',
  });
}
// The published manifest: the source one names TypeScript files for the workspace, and runs the
// app's lifecycle scripts. The version is the source's; the publish workflow sets the one it
// releases under.
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const published = {
  name: manifest.name,
  version: manifest.version,
  description:
    'The Naucto game engine: game documents, a headless Lua runtime, offline sound. ' +
    'Its types need a consumer on TypeScript moduleResolution "bundler".',
  license: 'GPL-3.0',
  repository: {
    type: 'git',
    url: 'git+https://github.com/Naucto/Frontend.git',
    directory: 'packages/engine',
  },
  type: 'module',
  main: './index.cjs',
  module: './index.js',
  types: './types/index.d.ts',
  exports: {
    ...Object.fromEntries(
      [...ENTRIES, 'docs'].map((name) => [
        name === 'index' ? '.' : `./${name}`,
        { types: `./types/${name}.d.ts`, import: `./${name}.js`, require: `./${name}.cjs` },
      ]),
    ),
    // A script for a page, not a module: it defines the global `Naucto`.
    './inspection/browser': './inspection.browser.js',
  },
  typesVersions: {
    '*': Object.fromEntries(
      [...ENTRIES, 'docs']
        .filter((name) => name !== 'index')
        .map((name) => [name, [`types/${name}.d.ts`]]),
    ),
  },
  dependencies: Object.fromEntries(DEPENDENCIES.map((name) => [name, manifest.dependencies[name]])),
  publishConfig: { registry: 'https://npm.pkg.github.com' },
  engineSource: { repository: 'https://github.com/Naucto/Frontend', commit: source },
};
// A local integration build must never be confused with the unmodified commit.
const changes = execFileSync('git', ['diff', 'HEAD', '--', 'src', 'scripts'], { cwd: root });
if (changes.length) {
  published.engineSource.patchHash = createHash('sha256').update(changes).digest('hex');
  published.version += `-local.${published.engineSource.patchHash.slice(0, 12)}`;
}
writeFileSync(resolve(root, 'dist/package.json'), `${JSON.stringify(published, null, 2)}\n`);
