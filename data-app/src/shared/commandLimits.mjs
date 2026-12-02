export const COMMAND_NAME_MAX_LENGTH = 40
export const COMMAND_DESCRIPTION_MAX_LENGTH = 160
export const COMMAND_PROMPT_MAX_LENGTH = 20_000

export function commandPromptLengthState(prompt) {
  const length = String(prompt ?? '').length
  return {
    length,
    limit: COMMAND_PROMPT_MAX_LENGTH,
    overLimit: length > COMMAND_PROMPT_MAX_LENGTH
  }
}
