import type { ReactNode } from "react";
import { Button, HorizonMark, Icon } from "../../../shared/ui";

export function PlannerLoading({
  label,
  rows = 4,
}: {
  label: string;
  rows?: number;
}) {
  return (
    <div className="list-card planner-loading" role="status">
      <div className="planner-loading-label">
        <HorizonMark />
        <span>{label}</span>
      </div>
      <div className="planner-loading-rows" aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <div className="planner-loading-row" key={index}>
            <span />
            <span>
              <i />
              <i />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PlannerEmpty({
  icon,
  title,
  description,
  actions,
  heading: Heading = "h2",
}: {
  icon: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  heading?: "h2" | "h3";
}) {
  return (
    <div className="list-card planner-content-state planner-content-empty">
      <span className="planner-state-icon">
        <Icon name={icon} size={24} />
      </span>
      <Heading>{title}</Heading>
      {description && <p>{description}</p>}
      {actions && <div className="planner-state-actions">{actions}</div>}
    </div>
  );
}

export function PlannerError({
  title,
  message,
  retry,
  retryLabel = "Retry",
  heading: Heading = "h2",
}: {
  title: string;
  message?: string;
  retry: () => void;
  retryLabel?: string;
  heading?: "h2" | "h3";
}) {
  return (
    <div className="list-card planner-content-state planner-content-error">
      <div role="alert">
        <span className="planner-state-icon">
          <Icon name="warning" size={24} />
        </span>
        <Heading>{title}</Heading>
        {message && <p>{message}</p>}
      </div>
      <Button variant="outline" onClick={retry}>
        {retryLabel}
      </Button>
    </div>
  );
}
