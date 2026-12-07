// Test-only fixtures. Fake token for unit tests; not a real credential.
export const TEST_SLACK_TOKEN = "test-only-slack-style-token";

export function fakeAuthHeader(): Record<string, string> {
  return { authorization: "Bearer test-only-token" };
}
