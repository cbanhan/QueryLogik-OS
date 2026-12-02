import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
const require = createRequire(import.meta.url)
const directory = await mkdtemp(join(tmpdir(), 'querylogik-report-tests-'))
const bundle = join(directory, 'run.cjs')
const browserBundle = join(directory, 'preview.js')
try {
  await build({ entryPoints: ['tests/reportExport.electron.mjs'], outfile: bundle, bundle: true, platform: 'node', format: 'cjs', external: ['electron'] })
  await build({ entryPoints: ['src/shared/reports/document.mjs'], outfile: browserBundle, bundle: true, platform: 'browser', format: 'iife', globalName: 'ReportDocument' })
  const child = spawn(require('electron'), [bundle], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '', REPORT_TEST_OUTPUT: directory, REPORT_BROWSER_MODULE: browserBundle } })
  process.exitCode = await new Promise(resolve => child.on('exit', code => resolve(code ?? 1)).on('error', error => { console.error(error.message); resolve(1) }))
} finally { await Promise.all([bundle, browserBundle].map(path => rm(path, { force: true }))) }
