import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { typeFamily } from '../../../shared/csvTypes.mjs'
import './CsvImportDialog.css'

const label = table => table.databaseName ? `${table.name} (${table.databaseName})` : table.name

export default function CsvImportDialog({ initialTable, onClose, onImported }) {
  const [file, setFile] = useState(null)
  const [targetIndex, setTargetIndex] = useState('')
  const [columns, setColumns] = useState([])
  const [mappings, setMappings] = useState([])
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [running, setRunning] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [progress, setProgress] = useState(null)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const idRef = useRef(null), alive = useRef(true), dialogRef = useRef(null), runningRef = useRef(false)
  const target = file?.tables[Number(targetIndex)]
  const locked = busy || running

  useEffect(() => {
    alive.current = true
    const previous = document.activeElement
    dialogRef.current?.focus()
    const unsubscribe = window.api.onCsvProgress(update => { if (update.id === idRef.current) setProgress(update) })
    return () => {
      alive.current = false
      unsubscribe()
      if (idRef.current) window.api.csvRelease(idRef.current).catch(() => {})
      previous?.focus?.()
    }
  }, [])

  async function loadColumns(nextFile, index) {
    setTargetIndex(String(index)); setColumns([]); setMappings([]); setPreview(null)
    const response = await window.api.csvColumns({ id: nextFile.id, target: nextFile.tables[index] })
    if (!alive.current) return
    if (!response.ok) throw new Error(response.error)
    setColumns(response.columns)
    setMappings(response.columns.map(column => {
      const index = nextFile.headers.findIndex(header => header.toLowerCase() === column.name.toLowerCase())
      return { column: column.name, source: column.generated ? 'default' : index >= 0 ? 'csv' : column.hasDefault ? 'default' : column.nullable ? 'null' : 'fixed', index: index >= 0 ? index : 0, value: typeFamily(column.dataType) === 'boolean' ? 'false' : '', emptyAsNull: false }
    }))
  }
  async function chooseFile() {
    setBusy(true); setError('')
    try {
      const response = await window.api.csvOpen()
      if (!alive.current) { if (response.id) await window.api.csvRelease(response.id); return }
      if (response.canceled) return
      if (!response.ok) throw new Error(response.error)
      idRef.current = response.id
      setFile(response); setPreview(null); setResult(null)
      const index = initialTable ? response.tables.findIndex(table => table.name === initialTable.name && table.schema === initialTable.schema && table.databaseId === initialTable.databaseId) : -1
      if (index >= 0) await loadColumns(response, index)
      else { setTargetIndex(''); setColumns([]); setMappings([]) }
    } catch (e) { if (alive.current) setError(e.message) }
    finally { if (alive.current) setBusy(false) }
  }
  async function selectTarget(value) {
    setBusy(true); setError('')
    try { await loadColumns(file, Number(value)) } catch (e) { setError(e.message) }
    finally { if (alive.current) setBusy(false) }
  }
  function update(index, patch) {
    setMappings(previous => previous.map((mapping, i) => i === index ? { ...mapping, ...patch } : mapping))
    setPreview(null); setError('')
  }
  async function validate() {
    setBusy(true); setError('')
    try {
      const response = await window.api.csvPreview({ id: file.id, target, mappings })
      if (!response.ok) throw new Error(response.error)
      if (alive.current) setPreview(response)
    } catch (e) { if (alive.current) setError(e.message) }
    finally { if (alive.current) setBusy(false) }
  }
  async function execute() {
    if (runningRef.current) return
    runningRef.current = true
    setRunning(true); setError(''); setProgress({ completed: 0, total: file.rowCount })
    try {
      const response = await window.api.csvExecute({ id: file.id, token: preview.token })
      if (!alive.current) return
      setResult(response)
      if (response.ok) onImported?.()
    } catch {
      if (alive.current) setResult({ ok: false, error: 'The import outcome could not be confirmed. Check the destination table before importing again.' })
    } finally { runningRef.current = false; if (alive.current) setRunning(false) }
  }
  async function cancel() {
    setCanceling(true)
    try { await window.api.csvRelease(file.id) } catch { setError('Could not request cancellation. Wait for the import result.') }
  }
  function keyboard(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!locked) onClose() }
    if (event.key === 'Tab') {
      const nodes = [...dialogRef.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]')]
      const first = nodes[0], last = nodes.at(-1)
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
  }
  return createPortal(<div className="csv-backdrop" onKeyDown={keyboard}>
    <section className="csv-dialog titlebar-no-drag" role="dialog" aria-modal="true" aria-labelledby="csv-title" tabIndex={-1} ref={dialogRef}>
      <header><div><h2 id="csv-title">Import CSV</h2><p>Insert new rows into a database table. This action requires write permission.</p></div><button onClick={onClose} disabled={locked} aria-label="Close CSV import">×</button></header>
      <div className="csv-body">
        <nav aria-label="Import steps">{['File & destination', 'Map columns', 'Preview & import'].map((text, index) => <span key={text} className={(preview ? 2 : columns.length ? 1 : 0) === index ? 'active' : ''}>{index + 1}. {text}</span>)}</nav>
        {!result && <>
          <div className="csv-file"><button onClick={chooseFile} disabled={locked}>Choose CSV…</button><span>{file ? `${file.name} · ${file.rowCount.toLocaleString()} rows` : 'UTF-8 · up to 10 MB / 10,000 rows'}</span></div>
          {file && <label className="csv-destination">Destination table<select value={targetIndex} disabled={locked} onChange={e => selectTarget(e.target.value)}><option value="" disabled>Choose a database and table…</option>{file.tables.map((table, index) => <option key={index} value={index}>{label(table)}</option>)}</select></label>}
          {!!columns.length && !preview && <>
            <p>Match each column or supply a value for every row. Empty CSV fields stay empty unless “Empty → NULL” is checked. Unmapped CSV fields are ignored.</p>
            <div className="csv-scroll"><table><thead><tr><th>Destination column</th><th>Value source</th><th>Value / CSV field</th></tr></thead><tbody>{columns.map((column, index) => {
              const mapping = mappings[index], family = typeFamily(column.dataType)
              return <tr key={column.name}><td><strong>{column.name}</strong><small>{column.dataType} · {column.generated ? 'Generated' : column.nullable ? 'Nullable' : 'Required'}</small></td><td><select aria-label={`Source for ${column.name}`} value={mapping.source} disabled={locked || column.generated} onChange={e => update(index, { source: e.target.value })}>
                {!column.generated && <><option value="csv">CSV field</option><option value="fixed">Fixed value</option>{family === 'timestamp' && <option value="now">Upload time (UTC)</option>}{column.nullable && <option value="null">NULL</option>}</>}
                {(column.hasDefault || column.nullable || column.generated) && <option value="default">Database default</option>}
              </select></td><td>
                {mapping.source === 'csv' && <><select aria-label={`CSV field for ${column.name}`} value={mapping.index} disabled={locked} onChange={e => update(index, { index: Number(e.target.value) })}>{file.headers.map((header, i) => <option value={i} key={header}>{header}</option>)}</select><label className="csv-null"><input type="checkbox" checked={mapping.emptyAsNull} disabled={locked} onChange={e => update(index, { emptyAsNull: e.target.checked })} /> Empty → NULL</label></>}
                {mapping.source === 'fixed' && (family === 'boolean' ? <select aria-label={`Value for ${column.name}`} value={mapping.value} disabled={locked} onChange={e => update(index, { value: e.target.value })}><option value="false">false</option><option value="true">true</option></select> : <input aria-label={`Value for ${column.name}`} type={family === 'date' ? 'date' : 'text'} placeholder={family === 'timestamp' ? '2026-10-22T12:00:00Z' : 'Value for every row'} value={mapping.value} disabled={locked} onChange={e => update(index, { value: e.target.value })} />)}
                {mapping.source === 'now' && <small>One timestamp when the import starts</small>}
                {mapping.source === 'default' && <small>{column.generated ? 'Assigned by database' : column.default ?? 'NULL'}</small>}
                {mapping.source === 'null' && <small>NULL for every row</small>}
              </td></tr>
            })}</tbody></table></div>
          </>}
          {preview && <>
            <h3>{preview.rowCount.toLocaleString()} new rows → {label(target)}</h3>
            <p>Showing the first {preview.rows.length} of {preview.rowCount.toLocaleString()} rows, with every destination column (up to 5 examples). All {preview.rowCount.toLocaleString()} rows will be imported using these mappings, not just the examples. Database defaults and generated values are labeled and assigned during import; upload-time values are illustrative until you confirm.</p>
            {target.dbType === 'redshift' && <p>Redshift does not enforce unique or foreign-key constraints. This import follows the database’s constraint behavior.</p>}
            <div className="csv-scroll csv-preview-scroll" tabIndex={0} role="region" aria-label="First five complete row examples; scroll horizontally to see all columns"><table><thead><tr>{preview.columns.map(column => <th key={column}>{column}</th>)}</tr></thead><tbody>{preview.rows.map((row, index) => <tr key={index}>{row.map((value, i) => <td key={i}>{value === null ? <em>NULL</em> : value?.previewLabel ? <em>{value.previewLabel}</em> : String(value)}</td>)}</tr>)}</tbody></table>{!preview.columns.length && <p>Every column will use its database default.</p>}</div>
          </>}
        </>}
        {running && <div role="status"><p>{progress?.phase === 'committing' ? 'Committing import…' : canceling ? 'Canceling and rolling back…' : `Inserting ${progress?.completed || 0} of ${file.rowCount} rows…`}</p><progress max={file.rowCount} value={progress?.completed || 0} /></div>}
        {error && <div className="csv-error" role="alert">{error}</div>}
        {result && <div className={result.ok ? 'csv-success' : 'csv-error'} role="status">{result.ok ? `${result.rowCount.toLocaleString()} rows imported into ${label(target)}.` : result.error}</div>}
      </div>
      <footer>{result ? <button onClick={onClose}>Done</button> : running ? <button onClick={cancel} disabled={canceling || progress?.phase === 'committing'}>{canceling ? 'Canceling…' : 'Cancel import'}</button> : <><button onClick={onClose} disabled={busy}>Cancel</button>{preview ? <><button onClick={() => setPreview(null)} disabled={busy}>Back to mapping</button><button className="csv-primary" onClick={execute} disabled={busy}>Import {preview.rowCount.toLocaleString()} rows</button></> : <button className="csv-primary" onClick={validate} disabled={busy || !columns.length}>{busy ? 'Preparing…' : 'Validate & preview'}</button>}</>}</footer>
    </section>
  </div>, document.body)
}
