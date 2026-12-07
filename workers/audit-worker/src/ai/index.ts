// Phase 3b barrel: context builder, injection screen, prompt assembler, output parser.
export { buildContext, hashLines, WITHHELD_LINE, WITHHELD_PATH, type BuildContextDeps } from './context-builder.js';
export { fileAliases, aliasOf } from './file-aliases.js';
export {
  INPUT_PATTERNS,
  OUTPUT_ONLY_PATTERNS,
  normalizeForScreen,
  screenIdentifier,
  screenLines,
  screenText,
  stripInvisible,
} from './injection-screen.js';
export { maskPemBlocks, redactForLlm, type RedactResult } from './redact.js';
export { createMemoryReader, createWorkspaceReader, isSensitiveFilePath, type SourceReader, type SourceReadResult } from './source-reader.js';
export { createTreeSitterSymbolParser, findEnclosing, languageForPath, type AiLanguage, type SymbolParser } from './symbols.js';
export {
  AI_PROMPT_VERSION,
  AiAssembleError,
  PURPOSE_TO_KIND,
  assembleLlmRequest,
  type AssembleInput,
  type AssembledPrompt,
} from './prompt-assembler.js';
export {
  MAX_SUMMARY_CHARS,
  parseAiOutput,
  type AiParseRejectReason,
  type AiParseResult,
  type AiParsedOutput,
} from './output-parser.js';
