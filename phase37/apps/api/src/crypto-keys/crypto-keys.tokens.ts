/** DI token for the active KEK adapter (local-dev or cloud-kms). Built in crypto-keys.module.ts from the env config. */
export const KEK_PROVIDER = Symbol('KEK_PROVIDER');
