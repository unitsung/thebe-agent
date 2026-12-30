import { useEffect, useState } from "react";
import {
  testLinkFragment,
  testLinkOrigin,
  testLinkProof,
} from "../../../../src/agent/communication/notifications/test-link.ts";
import { apiOrigin } from "../../shared/api.ts";
import type { AdminApi } from "../../shared/types.ts";

/** Retain the proof in memory across sign-in only. Never send it to a different API origin. */
export function useTestLink(
  connected: boolean,
  api: AdminApi,
  report: (success: boolean) => void
) {
  const [proof, setProof] = useState<string>();
  useEffect(() => {
    function capture() {
      if (!location.hash.startsWith(testLinkFragment)) return;
      const value = testLinkProof(location.hash);
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search
      );
      setProof(
        apiOrigin() === location.origin &&
          testLinkOrigin(location.origin, location.host)
          ? value
          : undefined
      );
    }
    capture();
    window.addEventListener("hashchange", capture);
    return () => window.removeEventListener("hashchange", capture);
  }, []);

  useEffect(() => {
    if (!proof || !connected) return;
    let current = true;
    function finish(success: boolean) {
      if (!current) return;
      setProof(undefined);
      report(success);
    }
    void api("/v1/notifications/test/receipt", "POST", {
      kind: "clicked",
      proof,
    }).then(
      () => finish(true),
      () => finish(false)
    );
    return () => {
      current = false;
    };
  }, [proof, connected, api, report]);
  return !!proof;
}
