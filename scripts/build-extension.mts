// Bundles the extension's scripts into extension/dist: bun scripts/build-extension.mts
// The controls are written for React and shipped with Preact, which runs the same components in a
// tenth of the code. They are injected into the page each time Hexmix opens, so their size is felt.
interface Resolver { onResolve(options: { filter: RegExp }, resolve: (args: { path: string }) => { path: string }): void }
declare const Bun: {
  build(options: object): Promise<{ outputs: { path: string; size: number }[] }>;
  resolveSync(name: string, from: string): string;
};

const { outputs } = await Bun.build({
  entrypoints: ['recolor.ts', 'dock.tsx', 'access.tsx', 'background.ts', 'keep.ts', 'panel.tsx', 'relay.ts'].map(file => `extension/src/${file}`),
  outdir: 'extension/dist',
  format: 'iife',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'preact',
    setup(build: Resolver) {
      build.onResolve({ filter: /^react(-dom)?(\/|$)/ }, ({ path }) => ({ path: Bun.resolveSync(path.replace(/^react(-dom)?/, 'preact/compat'), process.cwd()) }));
    },
  }],
});
for (const { path, size } of outputs) console.log(`${path.split('/').at(-1)} ${(size / 1000).toFixed(1)} KB`);
export {};
