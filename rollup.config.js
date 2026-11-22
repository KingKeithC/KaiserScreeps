/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-return */

import clear from 'rollup-plugin-clear';
import commonjs from '@rollup/plugin-commonjs';
import resolve from '@rollup/plugin-node-resolve';
import screeps from 'rollup-plugin-screeps';
import typescript from 'rollup-plugin-typescript2';
import { readFileSync, writeFileSync } from 'fs';
import { resolve as resolvePath } from 'path';
import { pathToFileURL } from 'url';

const debugBuild = process.env.KAISER_DEBUG === '1';

function readScreepsFile() {
  try {
    return JSON.parse(readFileSync('./screeps.json', 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

function getScreepsSettings() {
  if (process.env.SCREEPS_BUILDONLY) return null;

  const branch = process.env.SCREEPS_BRANCH ?? process.env.SCREEPS_DEST ?? process.env.DEST ?? 'unkn';
  const branchSettings = (readScreepsFile() ?? {})[branch];

  let screepsSettings = {
    token: branchSettings?.token ?? process.env.SCREEPS_TOKEN ?? null,
    protocol: branchSettings?.protocol ?? process.env.SCREEPS_PROTOCOL ?? 'https',
    hostname: branchSettings?.hostname ?? process.env.SCREEPS_HOSTNAME ?? 'screeps.com',
    port: branchSettings?.port ?? (process.env.SCREEPS_PORT && Number(process.env.SCREEPS_PORT)) ?? 443,
    path: branchSettings?.path ?? process.env.SCREEPS_PATH ?? '/',
    branch: branchSettings?.branch ?? branch,
  };

  for (const k in screepsSettings)
    if (!screepsSettings[k]) {
      console.log(`null Value for ${k} in settings`);
      return null;
    }

  return screepsSettings;
}

let cfg;
if (!(cfg = getScreepsSettings())) console.log('No destination specified - code will be compiled but not uploaded');

export default {
  input: 'src/Main.ts',
  external: ['screeps-profiler'],
  output: {
    file: 'dist/main.js',
    format: 'cjs',
    sourcemap: true,
    sourcemapFile: debugBuild ? resolvePath('dist/main.js.map') : undefined,
  },

  plugins: [
    clear({ targets: ['dist'] }),
    resolve({ rootDir: 'src' }),
    commonjs(),
    typescript({ tsconfig: './tsconfig.json', include: ['**/*.ts'], exclude: [] }),
    {
      name: 'screeps-profiler-module',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'screeps-profiler.js',
          source: readFileSync(require.resolve('screeps-profiler'), 'utf8'),
        });
      },
    },
    ...(debugBuild
      ? [
          {
            name: 'debug-source-map-url',
            writeBundle() {
              const bundlePath = resolvePath('dist/main.js');
              const mapPath = resolvePath('dist/main.js.map');
              const bundleCode = readFileSync(bundlePath, 'utf8');
              const sourceMap = JSON.parse(readFileSync(mapPath, 'utf8'));
              sourceMap.mappings = `;${sourceMap.mappings}`;
              writeFileSync(mapPath, JSON.stringify(sourceMap));
              writeFileSync(
                bundlePath,
                bundleCode.replace(
                  /\/\/# sourceMappingURL=.*$/m,
                  `//# sourceMappingURL=${pathToFileURL(resolvePath('dist/main.js.map')).href}`,
                ),
              );
            },
          },
        ]
      : [screeps({ config: cfg, dryRun: cfg === null })]),
  ],
};
