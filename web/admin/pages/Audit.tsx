import { useEffect, useState } from "react";
import { Banner, Button, Card } from "@douyinfe/semi-ui-19";
type AuditPage = {
  entries: Array<{
    id: string;
    timestamp: string;
    identity?: string;
    method: string;
    result?: string;
    summary?: string;
  }>;
  nextCursor?: string;
};
import type { AdminApi } from "../shared/types.ts";
import { when } from "../shared/types.ts";
import { useAdminLocale } from "../shared/locale.tsx";
import { errorMessage } from "../shared/api.ts";
import { auditPath } from "./operations-input.ts";

export function Audit({ apiCall }: { apiCall: AdminApi }) {
  const { language, t } = useAdminLocale();
  const [filters, setFilters] = useState({
    identity: "",
    method: "",
    result: "",
  });
  const [cursors, setCursors] = useState<string[]>([]);
  const [page, setPage] = useState<AuditPage>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    setPage(undefined);
    setError("");
    void apiCall(auditPath(filters, cursors.at(-1)))
      .then((result) => {
        if (!current) return;
        if (!Array.isArray(result.entries)) throw new Error(t("Unavailable"));
        setPage({
          entries: result.entries,
          nextCursor:
            typeof result.nextCursor === "string"
              ? result.nextCursor
              : undefined,
        });
      })
      .catch((reason) => {
        if (current) setError(errorMessage(reason));
      });
    return () => {
      current = false;
    };
  }, [apiCall, filters, cursors, t]);
  return (
    <>
      <Card className="admin-card">
        <form
          className="dialog-form"
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            setCursors([]);
            setFilters({
              identity: String(values.get("identity") ?? ""),
              method: String(values.get("method") ?? ""),
              result: String(values.get("result") ?? ""),
            });
          }}
        >
          <label>
            {t("Identity")}
            <input name="identity" />
          </label>
          <label>
            {t("Method")}
            <input name="method" />
          </label>
          <label>
            {t("Result")}
            <select name="result">
              <option value="">{t("All statuses")}</option>
              {["ok", "denied", "error"].map((key) => (
                <option key={key} value={key}>
                  {t(key)}
                </option>
              ))}
            </select>
          </label>
          <div className="form-actions">
            <Button htmlType="submit" theme="solid">
              {t("Filter")}
            </Button>
          </div>
        </form>
      </Card>
      {error ? (
        <Banner type="danger" description={error} />
      ) : !page ? (
        <p>{t("Loading…")}</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="audit-table">
              <thead>
                <tr>
                  {["Time", "Identity", "Method", "Result", "Summary"].map(
                    (label) => (
                      <th key={label}>{t(label)}</th>
                    )
                  )}
                </tr>
              </thead>
              <tbody>
                {page.entries.map((row) => (
                  <tr key={row.id}>
                    <td>{when(row.timestamp, language)}</td>
                    <td>{row.identity ?? "—"}</td>
                    <td>{row.method}</td>
                    <td>{t(row.result ?? "—")}</td>
                    <td>{row.summary ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!page.entries.length && <p>{t("No matching items")}</p>}
          <div className="row-actions">
            <Button
              disabled={!cursors.length}
              onClick={() => setCursors(cursors.slice(0, -1))}
            >
              {t("Previous")}
            </Button>
            <Button
              disabled={!page.nextCursor}
              onClick={() => {
                if (page.nextCursor) setCursors([...cursors, page.nextCursor]);
              }}
            >
              {t("Next")}
            </Button>
          </div>
        </>
      )}
    </>
  );
}
