/**
 * Production / Evals / All. A plain server-action form: zero client JS. Setting the
 * cookie in the action makes Next re-render the current page with the new filter.
 */
import { buttonClass } from "@/components/ui";
import { ENV_CHOICES, type EnvChoice } from "@/lib/env";
import { setEnvAction } from "./actions";

export function EnvSwitch({ env }: { env: EnvChoice }) {
  return (
    <form action={setEnvAction}>
      <fieldset className="grid grid-cols-3 p-0.5 rounded-control bg-sunken border border-line">
        <legend className="sr-only">Show runs from</legend>
        {ENV_CHOICES.map((c) => (
          <button
            key={c.value}
            type="submit"
            name="env"
            value={c.value}
            aria-pressed={c.value === env}
            title={
              c.value === "prod"
                ? "Hide eval runs (tag eval)"
                : c.value === "eval"
                  ? "Only eval runs (tag eval)"
                  : "Production and eval runs"
            }
            className="h-6 rounded-[5px] text-2xs font-medium text-muted hover:text-fg aria-pressed:bg-surface aria-pressed:text-fg aria-pressed:shadow-panel transition-colors"
          >
            {c.label}
          </button>
        ))}
      </fieldset>
    </form>
  );
}

/** Shown on an empty page when the switch is hiding runs. */
export function EnvHiddenNote({ env }: { env: EnvChoice }) {
  if (env === "all") return null;
  return (
    <form action={setEnvAction} className="flex items-center justify-center gap-2 text-muted">
      <span>
        Showing {env === "prod" ? "production runs only (eval runs are hidden)" : "eval runs only"}.
      </span>
      <button type="submit" name="env" value="all" className={buttonClass("secondary", "sm")}>
        Show all runs
      </button>
    </form>
  );
}
