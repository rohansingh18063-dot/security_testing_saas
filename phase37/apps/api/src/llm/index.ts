// Public surface of the LLM gateway for other feature modules (3b, 3c, 4b, ...). Import from '../llm', not from deep paths.
export { LlmModule } from './llm.module';
export type { LlmModuleOptions } from './llm.module';
export { LlmGatewayService } from './llm-gateway.service';
export { AiEnabledGuard } from './ai-enabled.guard';
export { isAiEnabled } from './llm.config';
export { AiDisabledException, LlmGatewayError, ProviderError } from './llm.errors';
export { buildUserMessage, capFreeText, countInjectionSignals, parseModelJson, wrapUntrusted, newDelimiterId, HARDENED_SYSTEM_PREAMBLE, FORBIDDEN_OUTPUT_KEYS } from './prompt-hardening';
export { createRedactor, redactText, redactParts } from './redaction/redactor';
export type { HttpClient, HttpRequest, HttpResponse, ApiKeyResolver, LlmProvider } from './llm.types';
