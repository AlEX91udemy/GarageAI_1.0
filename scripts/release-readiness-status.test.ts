import { describe, expect, it } from "vitest";
import { summarizeReadiness } from "./release-readiness-status.mjs";

describe("release readiness exit policy", () => {
  const passed = [{ status: "passed" }];
  const pending = [{ status: "passed" }, { status: "pending" }];
  const external = ["Owner confirmation"];
  const strict = "strict-public-release";

  it("keeps local diagnostics successful without calling a pending release ready", () => {
    expect(summarizeReadiness({ checks: pending, externalPending: external })).toMatchObject({
      mode: "local", status: "external-gates-pending", publicReleaseReady: false, exitCode: 0,
      summary: { passed: 1, failed: 0, pending: 2, localPending: 1, externalPending: 1 },
    });
    expect(summarizeReadiness({ checks: pending, externalPending: [] })).toMatchObject({
      status: "controlled-checks-pending", exitCode: 0,
    });
  });

  it.each([
    { checks: pending, externalPending: [] },
    { checks: passed, externalPending: external },
    { checks: pending, externalPending: external },
  ])("blocks strict release on either kind of pending gate", (gateState) => {
    expect(summarizeReadiness({ ...gateState, mode: strict })).toMatchObject({
      mode: strict, status: "blocked-by-pending-gates", publicReleaseReady: false, exitCode: 2,
    });
  });

  it.each(["local", strict] as const)("fails actual check failures in %s mode", (mode) => {
    expect(summarizeReadiness({ checks: [{ status: "failed" }], externalPending: external, mode })).toMatchObject({
      status: "blocked-by-local-checks", publicReleaseReady: false, exitCode: 1,
    });
  });

  it("returns strict readiness only when all checks and gates pass", () => {
    expect(summarizeReadiness({ checks: passed, externalPending: [], mode: strict, followUps: ["Nonblocking follow-up"] })).toMatchObject({
      status: "public-release-gates-passed", publicReleaseReady: true, exitCode: 0, summary: { followUps: 1 },
    });
    expect(summarizeReadiness({ checks: passed, externalPending: [] })).toMatchObject({
      status: "local-checks-passed", publicReleaseReady: false, exitCode: 0,
    });
  });
});
