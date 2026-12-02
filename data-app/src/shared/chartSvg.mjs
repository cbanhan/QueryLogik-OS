import * as echarts from 'echarts/core'
import { BarChart, LineChart, ScatterChart, PieChart, CustomChart } from 'echarts/charts'
import { GridComponent, TitleComponent, LegendComponent, TooltipComponent, MarkLineComponent, MarkAreaComponent, GraphicComponent, AriaComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { buildAdvancedChartOption, normalizeAdvancedChart } from './advancedCharts.mjs'

echarts.use([BarChart, LineChart, ScatterChart, PieChart, CustomChart, GridComponent, TitleComponent, LegendComponent, TooltipComponent, MarkLineComponent, MarkAreaComponent, GraphicComponent, AriaComponent, SVGRenderer])

export function renderAdvancedChartSvg(config, { width = 1200, height = 720 } = {}) {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height })
  try {
    const option = buildAdvancedChartOption(normalizeAdvancedChart(config), { dark: false, animation: false, width })
    chart.setOption({ ...option, backgroundColor: '#ffffff', animation: false })
    return chart.renderToSVGString()
  } finally { chart.dispose() }
}

export function renderChartOptionSvg(option, { width = 704, height = 350 } = {}) {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height })
  try {
    chart.setOption({ ...option, animation: false })
    return chart.renderToSVGString()
  } finally { chart.dispose() }
}
