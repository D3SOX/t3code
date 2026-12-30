import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";

type OrchestrationStage =
  | "caller"
  | "target"
  | "timeline"
  | "messages"
  | "acknowledge"
  | "dispatch"
  | "post_dispatch"
  | "discovery"
  | "handshake"
  | "gateway_before_send"
  | "gateway_after_send"
  | "reply_lost"
  | "peer_refusal"
  | "peer_response"
  | "follow_up"
  | "browser_install_pending"
  | "browser_install_failed"
  | "browser_unsupported"
  | "browser_root"
  | "browser_sandbox"
  | "browser_libraries"
  | "temp_directory"
  | "proxy_start"
  | "browser_spawn"
  | "browser_disconnect"
  | "cdp"
  | "navigation"
  | "screenshot"
  | "timeout"
  | "other";

/** Upstream reports the stage in telemetry, which this fork removed, so it is only accepted here. */
export function atStage<E extends OrchestratorMcpFailure>(error: E, _stage: OrchestrationStage): E {
  return error;
}

export function orchestrationFailure(_stage: OrchestrationStage, message: string) {
  return new OrchestratorMcpFailure({ code: "orchestration_error", message });
}
