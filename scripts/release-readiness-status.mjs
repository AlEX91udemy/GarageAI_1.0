/**
 * Keep a workstation diagnostic distinct from authorization to launch publicly.
 * Follow-ups tracked outside the release gates do not change the result.
 *
 * @param {{checks: {status: string}[], externalPending: string[], followUps?: string[], mode?: "local" | "strict-public-release"}} input
 */
export function summarizeReadiness({ checks, externalPending, followUps = [], mode = "local" }) {
  const passed = checks.filter((check) => check.status === "passed").length;
  const localPending = checks.filter((check) => check.status === "pending").length;
  const failed = checks.length - passed - localPending;
  const pending = localPending + externalPending.length;
  const strict = mode === "strict-public-release";

  let status;
  if (failed > 0) status = "blocked-by-local-checks";
  else if (strict && pending > 0) status = "blocked-by-pending-gates";
  else if (externalPending.length > 0) status = "external-gates-pending";
  else if (localPending > 0) status = "controlled-checks-pending";
  else status = strict ? "public-release-gates-passed" : "local-checks-passed";

  return {
    mode,
    status,
    publicReleaseReady: strict && failed === 0 && pending === 0,
    summary: { passed, failed, pending, localPending, externalPending: externalPending.length, followUps: followUps.length },
    exitCode: failed > 0 ? 1 : strict && pending > 0 ? 2 : 0,
  };
}
