import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { validateDistribution } from './src/shared/distribution.mjs'

const distribution = validateDistribution(JSON.parse(readFileSync(new URL('./distribution.json', import.meta.url))))
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)))
if (pkg.build.appId !== distribution.appId || pkg.build.productName !== distribution.name) {
  throw new Error('Package identity does not match distribution')
}
if (!distribution.managedServices && (pkg.build.publish || pkg.build.afterSign || pkg.build.afterAllArtifactBuild || pkg.build.mac.identity !== null)) {
  throw new Error('Community packaging must not use signing or managed update services')
}

export default defineConfig({
  main: {
    define: { __QUERYLOGIK_DISTRIBUTION__: JSON.stringify(distribution) },
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    plugins: [react()]
  }
})
