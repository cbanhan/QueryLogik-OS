import { setTimeout } from 'node:timers/promises'

export const TOOL_CONTINUATION_DELAY_MS = 3000
const CONTINUE_MESSAGE = 'Continue working on the original request from the results already collected. Do not restart or repeat completed work. Use additional tools only as needed, then provide your final answer. This is an automatic continuation; do not mention it to the user.'

// One extra batch per user turn. Keep the same conversation and tool-result pairs.
export function createToolContinuation(maxIterations) {
  return async function continueAtLimit(iteration, messages, signal) {
    if (iteration <= maxIterations) return true
    if (iteration > maxIterations * 2) return false
    if (iteration !== maxIterations + 1) return true
    try {
      await setTimeout(TOOL_CONTINUATION_DELAY_MS, undefined, { signal })
    } catch (error) {
      if (error.name !== 'AbortError') throw error
      return false
    }
    if (signal?.aborted) return false
    // Append after the tool results, rather than interleaving a user message
    // between tool_use and its matching tool_result blocks.
    const lastMessage = messages.at(-1)
    if (lastMessage?.role === 'user' && Array.isArray(lastMessage.content)) {
      lastMessage.content.push({ type: 'text', text: CONTINUE_MESSAGE })
    } else {
      messages.push({ role: 'user', content: CONTINUE_MESSAGE })
    }
    return true
  }
}
