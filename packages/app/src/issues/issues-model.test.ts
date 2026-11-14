import { describe, expect, it } from "vitest";
import {
  filterIssues,
  issueJobPrompt,
  issueLabels,
  plannerGoal,
  readAuthState,
  readOpenIssues,
} from "@/issues/issues-model";

const raw = [
  {
    kind: "issue",
    number: 139,
    title: "Add gift cards at checkout",
    url: "https://github.com/acme/storefront/issues/139",
    state: "OPEN",
    body: "Customers ask for them.",
    labels: ["feature"],
  },
  {
    kind: "issue",
    number: 142,
    title: "Basket total is 1p out on some discounted orders",
    url: "https://github.com/acme/storefront/issues/142",
    state: "OPEN",
    body: "Rounding happens per line.",
    labels: ["bug"],
  },
  {
    kind: "change_request",
    number: 150,
    title: "A PR",
    url: "u",
    state: "OPEN",
    body: null,
    labels: [],
  },
  {
    kind: "issue",
    number: 100,
    title: "Closed",
    url: "u",
    state: "CLOSED",
    body: null,
    labels: [],
  },
  { not: "an issue" },
];

describe("readOpenIssues", () => {
  it("keeps open issues only, newest first", () => {
    expect(readOpenIssues(raw).map((issue) => issue.number)).toEqual([142, 139]);
  });
});

describe("readAuthState", () => {
  it("passes the gh states through and treats anything else as an error", () => {
    expect(readAuthState("cli_missing")).toBe("cli_missing");
    expect(readAuthState(undefined)).toBe("authenticated");
    expect(readAuthState("weird")).toBe("error");
  });
});

describe("filterIssues", () => {
  const issues = readOpenIssues(raw);
  it("finds by number or by words in the title and labels", () => {
    expect(filterIssues(issues, "#139").map((issue) => issue.number)).toEqual([139]);
    expect(filterIssues(issues, "bug basket").map((issue) => issue.number)).toEqual([142]);
    expect(filterIssues(issues, "")).toHaveLength(2);
  });
});

describe("prompts", () => {
  const [basket, gift] = readOpenIssues(raw);
  it("briefs a job with the issue and how to close it", () => {
    const prompt = issueJobPrompt({
      issue: basket!,
      repo: "acme/storefront",
      closeWithPullRequest: true,
    });
    expect(prompt).toContain("GitHub issue #142 in acme/storefront");
    expect(prompt).toContain("Rounding happens per line.");
    expect(prompt).toContain('"Closes #142"');
    expect(
      issueJobPrompt({ issue: basket!, repo: "acme/storefront", closeWithPullRequest: false }),
    ).not.toContain("Closes");
  });

  it("gives the planner one goal with every issue", () => {
    const goal = plannerGoal({
      issues: [basket!, gift!],
      repo: "acme/storefront",
      closeWithPullRequest: true,
    });
    expect(goal).toContain("#142 Basket total");
    expect(goal).toContain("#139 Add gift cards");
    expect(goal).toContain("Closes #142, Closes #139");
  });

  it("labels the job with the issue", () => {
    expect(issueLabels(basket!, "acme/storefront")).toEqual({
      "ganger-issue": "acme/storefront#142",
      "ganger-issue-url": "https://github.com/acme/storefront/issues/142",
    });
  });
});
