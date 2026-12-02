import { useEffect, useMemo, useRef } from 'react'
import { acceptCompletion, autocompletion } from '@codemirror/autocomplete'
import { indentWithTab } from '@codemirror/commands'
import { sql, PostgreSQL } from '@codemirror/lang-sql'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { linter } from '@codemirror/lint'
import { Compartment, EditorState, Prec } from '@codemirror/state'
import { EditorView, keymap, placeholder as editorPlaceholder } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import { tags } from '@lezer/highlight'
import {
  SQL_KEYWORD_COMPLETIONS,
  buildSqlSchemaCompletions
} from '../utils/sqlCompletions'

const sqlHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--sql-syntax-keyword)', fontWeight: 600 },
  { tag: tags.operatorKeyword, color: 'var(--sql-syntax-keyword)', fontWeight: 600 },
  { tag: tags.atom, color: 'var(--sql-syntax-atom)' },
  { tag: tags.bool, color: 'var(--sql-syntax-atom)' },
  { tag: tags.number, color: 'var(--sql-syntax-number)' },
  { tag: tags.string, color: 'var(--sql-syntax-string)' },
  { tag: tags.comment, color: 'var(--sql-syntax-comment)', fontStyle: 'italic' },
  { tag: tags.variableName, color: 'var(--sql-syntax-variable)' },
  { tag: tags.name, color: 'var(--sql-syntax-variable)' },
  { tag: tags.punctuation, color: 'var(--color-text-secondary)' }
])

function buildExecutionDiagnosticExtension(executionError) {
  return linter(view => {
    const position = Number(executionError?.position)
    if (!Number.isFinite(position) || position < 1) return []

    const messageParts = [executionError?.message || 'Query failed.']
    if (executionError?.detail) messageParts.push(`Detail: ${executionError.detail}`)
    if (executionError?.hint) messageParts.push(`Hint: ${executionError.hint}`)

    const docLength = view.state.doc.length
    const from = Math.min(Math.max(position - 1, 0), docLength)
    const to = Math.min(from + 1, docLength)

    return [{
      from,
      to,
      severity: 'error',
      message: messageParts.join('\n\n')
    }]
  })
}

function isTableContext(beforeWord) {
  return /(?:\bFROM|\bJOIN|\bUPDATE|\bINTO|\bTABLE)\s+$/i.test(beforeWord) ||
    /\bDELETE\s+FROM\s+$/i.test(beforeWord)
}

export default function SqlEditor({
  value,
  onChange,
  onRun,
  executionError = null,
  disabled = false,
  placeholder = 'SELECT * FROM your_table LIMIT 100;',
  tables = [],
  dbType = 'postgres'
}) {
  const containerRef = useRef(null)
  const viewRef = useRef(null)
  const onChangeRef = useRef(onChange)
  const onRunRef = useRef(onRun)
  const completionsRef = useRef(SQL_KEYWORD_COMPLETIONS)
  const readOnlyCompartmentRef = useRef(new Compartment())
  const editableCompartmentRef = useRef(new Compartment())
  const executionDiagnosticsCompartmentRef = useRef(new Compartment())
  const syncingExternalValueRef = useRef(false)
  const completionOptions = useMemo(
    () => [
      ...SQL_KEYWORD_COMPLETIONS,
      ...buildSqlSchemaCompletions(tables, { dialect: dbType === 'mysql' ? 'mysql' : 'postgres' })
    ],
    [tables, dbType]
  )

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    onRunRef.current = onRun
  }, [onRun])

  useEffect(() => {
    completionsRef.current = completionOptions
  }, [completionOptions])

  useEffect(() => {
    if (!containerRef.current) return undefined

    function schemaCompletionSource(context) {
      const word = context.matchBefore(/[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)?$/)
      if (!word || (word.from === word.to && !context.explicit)) return null

      const beforeWord = context.state.doc.sliceString(Math.max(0, word.from - 80), word.from)
      const preferTables = isTableContext(beforeWord)
      const options = preferTables
        ? completionsRef.current.map(option => {
          if (option.kind === 'table' || option.kind === 'schema') {
            return { ...option, boost: (option.boost || 0) + 80 }
          }
          if (option.kind === 'column') {
            return { ...option, boost: (option.boost || 0) - 20 }
          }
          return option
        })
        : completionsRef.current

      return {
        from: word.from,
        options,
        validFor: /^[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)?$/
      }
    }

    const view = new EditorView({
      parent: containerRef.current,
      state: EditorState.create({
        doc: value || '',
        extensions: [
          basicSetup,
          sql({ dialect: PostgreSQL, upperCaseKeywords: true }),
          autocompletion({ override: [schemaCompletionSource] }),
          Prec.highest(syntaxHighlighting(sqlHighlightStyle)),
          editorPlaceholder(placeholder),
          EditorView.lineWrapping,
          readOnlyCompartmentRef.current.of(EditorState.readOnly.of(disabled)),
          editableCompartmentRef.current.of(EditorView.editable.of(!disabled)),
          executionDiagnosticsCompartmentRef.current.of(buildExecutionDiagnosticExtension(executionError)),
          Prec.highest(keymap.of([
            {
              key: 'Mod-Enter',
              run() {
                onRunRef.current?.()
                return true
              }
            },
            {
              key: 'Tab',
              run(view) {
                return acceptCompletion(view) || indentWithTab.run(view)
              }
            }
          ])),
          EditorView.updateListener.of(update => {
            if (!update.docChanged) return
            if (syncingExternalValueRef.current) return
            onChangeRef.current?.(update.state.doc.toString())
          })
        ]
      })
    })

    viewRef.current = view

    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return

    view.dispatch({
      effects: [
        readOnlyCompartmentRef.current.reconfigure(EditorState.readOnly.of(disabled)),
        editableCompartmentRef.current.reconfigure(EditorView.editable.of(!disabled))
      ]
    })
  }, [disabled])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return

    view.dispatch({
      effects: executionDiagnosticsCompartmentRef.current.reconfigure(
        buildExecutionDiagnosticExtension(executionError)
      )
    })
  }, [executionError])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return

    const nextValue = value || ''
    const currentValue = view.state.doc.toString()
    if (nextValue === currentValue) return

    syncingExternalValueRef.current = true
    try {
      view.dispatch({
        changes: {
          from: 0,
          to: view.state.doc.length,
          insert: nextValue
        }
      })
    } finally {
      syncingExternalValueRef.current = false
    }
  }, [value])

  return <div ref={containerRef} className="sql-editor" />
}
