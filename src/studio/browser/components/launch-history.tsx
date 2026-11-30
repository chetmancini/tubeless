import type { StudioLaunchMetadata } from "../../shared/launch-metadata.js";

export function LaunchHistory({
  launch,
  commandAvailable,
}: {
  launch: StudioLaunchMetadata | null;
  commandAvailable?: boolean;
}) {
  if (!launch)
    return <p class="form-empty">Launch attribution and inputs were not recorded for this run.</p>;
  return (
    <section class="launch-history">
      <div class="section-title">
        <span>Launch</span>
      </div>
      {commandAvailable === false && (
        <p>This command is no longer available. Choose a current command to start a new run.</p>
      )}
      <dl class="run-definition-facts">
        <dt>Actor</dt>
        <dd>
          {launch.actor
            ? `${launch.actor.label ?? launch.actor.id} (${launch.actor.kind})`
            : "Not recorded"}
          {launch.actor?.label && launch.actor.label !== launch.actor.id && (
            <code> {launch.actor.id}</code>
          )}
        </dd>
        <dt>Trigger</dt>
        <dd>{launch.trigger}</dd>
        <dt>Command</dt>
        <dd>
          <code>{launch.commandId}</code>
        </dd>
        <dt>Launch ID</dt>
        <dd>
          <code>{launch.launchId}</code>
        </dd>
        {launch.deploymentId && (
          <>
            <dt>Runner</dt>
            <dd>{launch.target === "local" ? "Local Bun" : "Cloudflare"}</dd>
          </>
        )}

        <dt>Deployment</dt>
        <dd>
          <code>{launch.deploymentId ?? "Not recorded"}</code>
        </dd>
        <dt>Definition</dt>
        <dd>
          <code>{launch.definitionId ?? "Not recorded"}</code>
        </dd>
        {launch.inputs.recorded.map((input) => (
          <>
            <dt key={input.key}>{input.key}</dt>
            <dd>
              {input.value === undefined ? (
                "Not supplied"
              ) : (
                <code>{JSON.stringify(input.value)}</code>
              )}
            </dd>
          </>
        ))}
        {launch.recoveryRunIds && launch.recoveryRunIds.length > 1 && (
          <>
            <dt>Execution attempts</dt>
            <dd>
              <ul>
                {launch.recoveryRunIds.map((runId) => (
                  <li key={runId}>
                    <a href={`?run=${encodeURIComponent(runId)}`}>{runId}</a>
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
      <p class="field-hint">
        {launch.inputs.omitted.length
          ? `Input values not recorded: ${launch.inputs.omitted.join(", ")}.`
          : "All declared inputs were permitted in history."}
      </p>
    </section>
  );
}
