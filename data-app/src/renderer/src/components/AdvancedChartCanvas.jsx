import { useEffect, useRef, useState } from 'react'
import * as echarts from 'echarts/core'
import { BarChart, LineChart, PieChart, ScatterChart, CustomChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent, TitleComponent, MarkLineComponent, MarkAreaComponent, AriaComponent, DatasetComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { buildAdvancedChartOption } from '../../../shared/advancedCharts.mjs'

echarts.use([BarChart, LineChart, PieChart, ScatterChart, CustomChart, GridComponent, LegendComponent, TooltipComponent, TitleComponent, MarkLineComponent, MarkAreaComponent, AriaComponent, DatasetComponent, SVGRenderer])

export default function AdvancedChartCanvas({ config, height, theme, onReady }) {
  const hostRef = useRef(null)
  const chartRef = useRef(null)
  const readyRef = useRef(onReady)
  readyRef.current = onReady
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark')
  const [error, setError] = useState(false)

  useEffect(() => {
    const observer = new MutationObserver(() => setDark(document.documentElement.dataset.theme === 'dark'))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const host = hostRef.current
    const chart = echarts.init(host, null, { renderer: 'svg' })
    chartRef.current = chart
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!chart.isDisposed()) {
          chart.resize()
          const width = Math.max(140, host.clientWidth - 48)
          chart.setOption({ title: { textStyle: { width }, subtextStyle: { width } } })
        }
      })
    })
    observer.observe(host)
    readyRef.current?.(chart)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      readyRef.current?.(null)
      chartRef.current = null
      chart.dispose()
    }
  }, [])

  useEffect(() => {
    try {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      chartRef.current?.setOption(buildAdvancedChartOption(config, { dark: theme ? theme === 'dark' : dark, animation: !reducedMotion, width: hostRef.current?.clientWidth || 720 }), { notMerge: true })
      setError(false)
    } catch {
      chartRef.current?.clear()
      setError(true)
    }
  }, [config, dark, theme])

  return (
    <div style={{ position: 'relative', minWidth: 0 }}>
      <div ref={hostRef} style={{ width: '100%', height: height || 'max(300px, var(--chat-chart-height, 340px))', minHeight: 280 }} />
      {error && <div role="status" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 24, background: 'var(--color-background-primary)', color: 'var(--color-text-secondary)', fontSize: 12 }}>This chart could not be displayed. Ask the assistant to revise it.</div>}
    </div>
  )
}
