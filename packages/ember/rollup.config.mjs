import { readFileSync } from 'node:fs'
import { babel } from '@rollup/plugin-babel'
import { Addon } from '@embroider/addon-dev/rollup'

const addon = new Addon({ srcDir: 'src', destDir: 'dist' })

/** @type {import('rollup').RollupOptions} */
export default {
  output: addon.output(),
  plugins: [
    addon.publicEntrypoints(['index.js', 'services/biscuit.js']),
    // The host app resolves `service:biscuit` through this re-export.
    addon.appReexports(['services/biscuit.js']),
    addon.dependencies(),
    babel({ extensions: ['.js', '.gjs', '.ts', '.gts'], babelHelpers: 'bundled' }),
    addon.gjs(),
    addon.declarations(
      'declarations',
      'ember-tsc --declaration --emitDeclarationOnly --noEmit false',
    ),
    // The stylesheet is optional and no module imports it, so it is copied as it is.
    // A host app imports `@biscuit-ts/ember/styles/biscuit.css`.
    {
      name: 'biscuit-styles',
      buildStart() {
        this.addWatchFile('src/styles/biscuit.css')
      },
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'styles/biscuit.css',
          source: readFileSync('src/styles/biscuit.css', 'utf8'),
        })
      },
    },
    addon.clean(),
  ],
}
