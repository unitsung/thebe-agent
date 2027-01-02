import type { ReactNode } from "react";
import "./entity.css";

/**
 * One card for a service, plugin, server or skill. Every line is clamped, so a
 * grid of them lines up without measuring.
 */
export function EntityCard({
  icon,
  title,
  subtitle,
  description,
  tags,
  actions,
  onOpen,
}: {
  icon: ReactNode;
  title: string;
  subtitle?: ReactNode;
  /** Pass an empty string to keep the two lines blank. */
  description?: string;
  tags?: ReactNode;
  actions?: ReactNode;
  onOpen?: () => void;
}) {
  return (
    <article className="entity-card">
      <div className="entity-card-head">
        {icon}
        <div className="entity-card-title">
          {onOpen ? (
            <button type="button" title={title} onClick={onOpen}>
              {title}
            </button>
          ) : (
            <strong title={title}>{title}</strong>
          )}
          {subtitle !== undefined && <small>{subtitle}</small>}
        </div>
      </div>
      {description !== undefined && (
        <p className="entity-card-desc" title={description}>
          {description}
        </p>
      )}
      <div className="entity-card-foot">
        <div className="entity-card-tags">{tags}</div>
        <div className="row-actions">{actions}</div>
      </div>
    </article>
  );
}
