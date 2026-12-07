import type { T2PageConfig } from "./T2ModulePage";

const hypo = (
  <p className="mt-2">
    Some findings are pattern-based hypotheses: the rule saw a shape that is often a problem, but it cannot see your
    business logic. Treat them as leads to review.
  </p>
);

export const AUTH_CONFIG: T2PageConfig = {
  moduleId: "02",
  slug: "auth",
  title: "Login and permissions",
  moduleName: "Authentication and authorization",
  areaLabel: "login and permissions",
  checkIds: ["authz_static_rules"],
  intro: (
    <>
      <p>
        This page lists places in your code where sign-in or permission checks look weak or missing, such as routes with
        no visible login check or weak token handling. Results come from fixed code rules.
      </p>
      <p className="mt-2">Audits check this only when the Authentication and authorization module is selected.</p>
    </>
  ),
  limitations: (
    <>
      <p>Static rules cannot see how your running system decides who may do what. Route and ownership findings are hypotheses.</p>
      {hypo}
    </>
  ),
};

export const ERRORS_CONFIG: T2PageConfig = {
  moduleId: "11",
  slug: "errors",
  title: "Errors and logging",
  moduleName: "Error handling and logging",
  areaLabel: "error handling and logging",
  checkIds: ["errors_logging_static_rules"],
  intro: (
    <>
      <p>
        This page lists code that handles errors or writes logs in risky ways, such as swallowed errors or log lines that
        may include sensitive data. Results come from fixed code rules.
      </p>
      <p className="mt-2">Audits check this only when the Error handling and logging module is selected.</p>
    </>
  ),
  limitations: (
    <>
      <p>The rules read code only. They do not look at real logs, alerting or monitoring set-ups.</p>
      {hypo}
    </>
  ),
};

export const RELIABILITY_CONFIG: T2PageConfig = {
  moduleId: "19",
  slug: "reliability",
  title: "Reliability",
  moduleName: "Reliability and availability",
  areaLabel: "reliability",
  checkIds: ["reliability_static_rules"],
  intro: (
    <>
      <p>
        This page lists code patterns that can make your app fail under load or when a dependency is slow, such as network
        calls with no timeout, missing retries or unbounded loops. Results come from fixed code rules.
      </p>
      <p className="mt-2">Audits check this only when the Reliability and availability module is selected.</p>
    </>
  ),
  limitations: (
    <>
      <p>Nothing was load-tested or run. Uptime, failover and backups are not assessed by this page.</p>
      {hypo}
    </>
  ),
};

export const AI_SECURITY_CONFIG: T2PageConfig = {
  moduleId: "20",
  slug: "ai-security",
  title: "AI and LLM security",
  moduleName: "AI/LLM security",
  areaLabel: "AI and LLM security",
  checkIds: ["ai_security_static_rules"],
  intro: (
    <>
      <p>
        This page lists risky ways your own code uses AI models, such as passing user text straight into a prompt or
        running model output as code. It is about your code, not about this product&apos;s own AI help. Results come from
        fixed code rules.
      </p>
      <p className="mt-2">Audits check this only when the AI/LLM security module is selected.</p>
    </>
  ),
  limitations: (
    <>
      <p>The rules cover the code patterns they know. Model behaviour, prompts stored outside code and third-party AI services are not tested.</p>
      {hypo}
    </>
  ),
};

export const TESTS_CONFIG: T2PageConfig = {
  moduleId: "12",
  slug: "tests",
  title: "Tests",
  moduleName: "Testing and QA",
  areaLabel: "tests",
  checkIds: ["test_inventory", "test_quality_static"],
  showInventory: true,
  intro: (
    <>
      <p>
        This page reads your test files without running them. It counts tests and flags skipped, focused, empty and
        assertion-free tests. Test results and coverage show as Not run unless a sandbox run exists.
      </p>
      <p className="mt-2">Audits check this only when the Testing and QA module is selected.</p>
    </>
  ),
  limitations: (
    <>
      <p>
        This is a static reading. Counts are approximate, and no test was executed, so nothing here says your tests pass
        or that your code is covered. A coverage figure, if shown, is what a committed report claims.
      </p>
    </>
  ),
};
