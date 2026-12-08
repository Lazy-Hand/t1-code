// Pinned local build: never report telemetry, and refuse auto-updates that would restore it.
process.env.T3CODE_TELEMETRY_ENABLED = "false";
process.env.DO_NOT_TRACK = "1";
process.env.T3CODE_OTEL_SDK_DISABLED = "true";
process.env.OTEL_SDK_DISABLED = "true";
process.env.T3CODE_DISABLE_AUTO_UPDATE = "true";
