import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { CSV_MAX_BYTES, parseCsv, prepareImport, buildRowPreview } from './core.mjs'
import { inspectTable, executeImport } from './database.mjs'

export function registerCsvImport({ ipcMain, dialog, BrowserWindow, getContext, openClient, closeClient, cancelQuery }) {
  const jobs = new Map()
  const observedSenders = new WeakSet()
  const sameContext = (a, b) => a?.scopeKey && a.scopeKey === b?.scopeKey && a.intent === b?.intent
  const getJob = (event, id) => {
    const job = jobs.get(event.sender.id)
    if (!job || job.id !== id) throw new Error('CSV import expired. Choose the file again.')
    if (!sameContext(job.context, getContext())) throw new Error('The connection changed. Open a new import.')
    return job
  }
  const safe = handler => async (event, payload) => {
    try { return await handler(event, payload) } catch (error) { return { ok: false, error: error.code ? `Could not prepare the import (${String(error.code).replace(/[^a-z0-9_]/gi, '').slice(0, 60)}). Check database permissions and connection.` : error.message } }
  }
  ipcMain.handle('csv:open', safe(async event => {
    const context = getContext()
    if (!context?.scopeKey || !context.tables?.length) throw new Error('Connect to a database with writable tables first.')
    if (jobs.get(event.sender.id)?.running) throw new Error('An import is already running.')
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { title: 'Import CSV', filters: [{ name: 'CSV', extensions: ['csv'] }], properties: ['openFile'] })
    if (result.canceled) return { ok: false, canceled: true }
    if (!sameContext(context, getContext())) throw new Error('The connection changed. Choose the file again.')
    const path = result.filePaths[0], info = await stat(path)
    if (!info.isFile() || info.size > CSV_MAX_BYTES) throw new Error('Choose a CSV file no larger than 10 MB.')
    const bytes = await readFile(path)
    if (bytes.length > CSV_MAX_BYTES) throw new Error('CSV must be no larger than 10 MB.')
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { throw new Error('Save the CSV using UTF-8 encoding.') }
    const csv = parseCsv(text)
    const job = { id: randomUUID(), context, csv, name: basename(path), running: false, canceled: false }
    jobs.set(event.sender.id, job)
    if (!observedSenders.has(event.sender)) {
      observedSenders.add(event.sender)
      const senderId = event.sender.id
      event.sender.once('destroyed', () => {
        const current = jobs.get(senderId)
        if (current) { current.canceled = true; if (current.client) cancelQuery(current.client).catch(() => {}) }
        jobs.delete(senderId)
      })
    }
    return { ok: true, id: job.id, name: job.name, headers: csv.headers, rowCount: csv.rows.length, sample: csv.rows.slice(0, 5), tables: context.tables }
  }))
  ipcMain.handle('csv:columns', safe(async (event, { id, target }) => {
    const job = getJob(event, id)
    if (job.running || job.result) throw new Error('Open a new import to change the destination.')
    const table = job.context.tables.find(t => t.schema === target?.schema && t.name === target?.name && t.databaseId === target?.databaseId)
    if (!table) throw new Error('Choose a table from the active connection.')
    const client = await openClient(job.context, table)
    try {
      const columns = await inspectTable(client, table.dbType, table)
      getJob(event, id)
      if (columns.length > 200) throw new Error('Imports support at most 200 destination columns.')
      return { ok: true, columns }
    } finally { await closeClient(client) }
  }))
  ipcMain.handle('csv:preview', safe(async (event, { id, target, mappings }) => {
    const job = getJob(event, id)
    if (job.running || job.result) throw new Error('Open a new import to change the preview.')
    const table = job.context.tables.find(t => t.schema === target?.schema && t.name === target?.name && t.databaseId === target?.databaseId)
    if (!table) throw new Error('Choose a table from the active connection.')
    const client = await openClient(job.context, table)
    try {
      const columns = await inspectTable(client, table.dbType, table)
      const plan = prepareImport(job.csv, columns, mappings, table.dbType)
      getJob(event, id)
      const token = randomUUID()
      job.preview = { token, table, columns, mappings }
      return { ok: true, token, ...buildRowPreview(plan, columns), rowCount: plan.rows.length, uploadTime: plan.uploadTime }
    } finally { await closeClient(client) }
  }))
  ipcMain.handle('csv:execute', safe(async (event, { id, token }) => {
    const job = getJob(event, id)
    if (job.result) return job.result
    if (job.running) throw new Error('This import is already running.')
    if (!job.preview || job.preview.token !== token) throw new Error('Preview the import before inserting.')
    job.running = true
    const checkCanceled = () => {
      if (job.canceled || event.sender.isDestroyed() || !sameContext(job.context, getContext())) throw new Error('Import canceled.')
    }
    try {
      checkCanceled()
      const { table, columns, mappings } = job.preview
      job.client = await openClient(job.context, table)
      job.client.on?.('error', () => { job.canceled = true })
      job.result = await executeImport({ client: job.client, type: table.dbType, table, csv: job.csv, columns, mappings, checkCanceled,
        onProgress: (completed, total, phase = 'inserting') => { if (!event.sender.isDestroyed()) event.sender.send('csv:progress', { id, completed, total, phase }) }
      })
      return job.result
    } catch (error) {
      job.result = { ok: false, error: error.code ? 'Could not open the import connection. No rows were imported.' : error.message }
      return job.result
    } finally {
      if (job.client) await closeClient(job.client)
      job.client = null
      job.running = false
      job.csv = null
      job.preview = null
    }
  }))
  ipcMain.handle('csv:release', safe(async (event, { id }) => {
    const job = jobs.get(event.sender.id)
    if (!job || job.id !== id) return { ok: true }
    job.canceled = true
    if (job.running) {
      if (job.client) cancelQuery(job.client).catch(() => {})
    } else jobs.delete(event.sender.id)
    return { ok: true }
  }))
}
