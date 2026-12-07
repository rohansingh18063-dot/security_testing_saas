// Written, not yet run.
import { describe, expect, it } from "vitest";
import {
  accessExplanation,
  accessLabel,
  accessLevel,
  commitSubject,
  filterRepos,
  isGithubInstallUrl,
  parseRepoFullName,
  pinnedLabel,
  shortSha,
  unwrapList,
} from "./helpers";

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("shortSha", () => {
  it("shows seven lowercase characters of a full sha", () => {
    expect(shortSha(SHA)).toBe("0123456");
    expect(shortSha(SHA.toUpperCase())).toBe("0123456");
    expect(shortSha(SHA, 10)).toBe("0123456789");
  });
  it("never presents a non-sha as a commit id", () => {
    expect(shortSha("main")).toBe("unknown");
    expect(shortSha("0123456")).toBe("unknown");
    expect(shortSha(null)).toBe("unknown");
    expect(shortSha(undefined)).toBe("unknown");
  });
});

describe("pinnedLabel", () => {
  it("uses the pinned wording with and without a branch", () => {
    expect(pinnedLabel(SHA, "main")).toBe("Pinned to 0123456 on main");
    expect(pinnedLabel(SHA)).toBe("Pinned to 0123456");
  });
});

describe("commitSubject", () => {
  it("keeps only the first line", () => {
    expect(commitSubject("Fix login\n\nLong body")).toBe("Fix login");
    expect(commitSubject("Fix login\r\nbody")).toBe("Fix login");
  });
  it("truncates with an ellipsis at the limit", () => {
    const out = commitSubject("x".repeat(300), 200);
    expect(out).toHaveLength(200);
    expect(out.endsWith("…")).toBe(true);
  });
  it("handles empty text", () => {
    expect(commitSubject("")).toBe("");
  });
});

describe("parseRepoFullName", () => {
  it("splits owner and repo", () => {
    expect(parseRepoFullName("acme/web.app_1")).toEqual({ owner: "acme", repo: "web.app_1" });
  });
  it("rejects malformed names", () => {
    for (const bad of ["acme", "a/b/c", "/repo", "acme/", "acme/..", "acme/.", "ac me/repo", "acme/re po", "-acme/repo", ""]) {
      expect(parseRepoFullName(bad)).toBeNull();
    }
  });
});

describe("filterRepos", () => {
  const repos = [{ fullName: "Acme/Api" }, { fullName: "acme/web" }, { fullName: "other/tool" }];
  it("filters case-insensitively and trims", () => {
    expect(filterRepos(repos, "  ACME ")).toHaveLength(2);
    expect(filterRepos(repos, "tool")).toEqual([{ fullName: "other/tool" }]);
  });
  it("returns everything for an empty query and nothing for no match", () => {
    expect(filterRepos(repos, "")).toHaveLength(3);
    expect(filterRepos(repos, "zzz")).toEqual([]);
  });
});

describe("accessLevel", () => {
  const base = { contents: "read", metadata: "read", pullRequests: "none" } as const;
  it("maps contents permission to plain wording", () => {
    expect(accessLabel(accessLevel(base))).toBe("Read only");
    expect(accessLabel(accessLevel({ ...base, contents: "write" }))).toBe("Can write branches");
    expect(accessLabel(accessLevel({ ...base, contents: "none" }))).toBe("No code access");
  });
  it("is unknown rather than read-only when the grant is missing or unrecognised", () => {
    expect(accessLevel(null)).toBe("unknown");
    expect(accessLevel({ ...base, contents: "admin" as never })).toBe("unknown");
    expect(accessLabel("unknown")).toBe("Access level unknown");
  });
  it("mentions pull requests without calling it branch write", () => {
    const text = accessExplanation({ ...base, pullRequests: "write" });
    expect(text).toContain("open pull requests");
    expect(text).toContain("cannot change your branches");
  });
});

describe("isGithubInstallUrl", () => {
  it("accepts https github.com only", () => {
    expect(isGithubInstallUrl("https://github.com/apps/my-app/installations/new?state=abc")).toBe(true);
    expect(isGithubInstallUrl("http://github.com/apps/x")).toBe(false);
    expect(isGithubInstallUrl("https://github.com.evil.test/apps/x")).toBe(false);
    expect(isGithubInstallUrl("https://user:pw@github.com/apps/x")).toBe(false);
    expect(isGithubInstallUrl("javascript:alert(1)")).toBe(false);
    expect(isGithubInstallUrl("not a url")).toBe(false);
  });
});

describe("unwrapList", () => {
  it("accepts a bare array or a wrapped one", () => {
    expect(unwrapList<number>([1, 2], "repos")).toEqual([1, 2]);
    expect(unwrapList<number>({ repos: [3] }, "repos")).toEqual([3]);
  });
  it("returns an empty list for anything else", () => {
    expect(unwrapList(null, "repos")).toEqual([]);
    expect(unwrapList({ repos: "x" }, "repos")).toEqual([]);
    expect(unwrapList("x", "repos")).toEqual([]);
  });
});
