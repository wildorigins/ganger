// Daemon configuration inputs. General provider credentials and executable/runtime
// controls remain available to managed launches and their agent processes.
export const DAEMON_SETTING_ENV_KEYS = [
  "MCP_DEBUG",
  "OPENAI_STT_BASE_URL",
  "OPENAI_TTS_BASE_URL",
  "GANGER_ALLOWED_HOSTS",
  "GANGER_CORS_ORIGINS",
  "GANGER_DICTATION_ENABLED",
  "GANGER_DICTATION_LANGUAGE",
  "GANGER_DICTATION_LOCAL_STT_MODEL",
  "GANGER_DICTATION_STT_PROVIDER",
  "GANGER_GIT_CONCURRENCY",
  "GANGER_GIT_MAX_PROCESSES_PER_SECOND",
  "GANGER_GIT_MAX_PROCESS_CONCURRENCY",
  "GANGER_HOSTNAMES",
  "GANGER_LISTEN",
  "GANGER_LOCAL_MODELS_DIR",
  "GANGER_LOG",
  "GANGER_LOG_CONSOLE_FORMAT",
  "GANGER_LOG_CONSOLE_LEVEL",
  "GANGER_LOG_FILE_LEVEL",
  "GANGER_LOG_FILE_PATH",
  "GANGER_LOG_FILE_ROTATE_COUNT",
  "GANGER_LOG_FILE_ROTATE_SIZE",
  "GANGER_LOG_FORMAT",
  "GANGER_LOG_LEVEL",
  "GANGER_LOG_ROTATE_COUNT",
  "GANGER_LOG_ROTATE_SIZE",
  "GANGER_PASSWORD",
  "GANGER_PLUGIN_REGISTRY",
  "GANGER_SERVICE_PROXY_ENABLED",
  "GANGER_SERVICE_PROXY_LISTEN",
  "GANGER_SERVICE_PROXY_PUBLIC_BASE_URL",
  "GANGER_TRUSTED_PROXIES",
  "GANGER_VOICE_LANGUAGE",
  "GANGER_VOICE_LLM_PROVIDER",
  "GANGER_VOICE_LOCAL_STT_MODEL",
  "GANGER_VOICE_LOCAL_TTS_MODEL",
  "GANGER_VOICE_LOCAL_TTS_SPEAKER_ID",
  "GANGER_VOICE_LOCAL_TTS_SPEED",
  "GANGER_VOICE_MODE_ENABLED",
  "GANGER_VOICE_STT_PROVIDER",
  "GANGER_VOICE_TTS_PROVIDER",
  "GANGER_VOICE_TURN_DETECTION_PROVIDER",
  "GANGER_WEB_UI_DIST_DIR",
  "GANGER_WEB_UI_ENABLED",
  "PORT",
  "STT_CONFIDENCE_THRESHOLD",
  "STT_MODEL",
  "TTS_MODEL",
  "TTS_VOICE",
] as const;

const CONFIG_CONTEXT_ENV_KEYS = [
  "GANGER_NODE_ENV",
  "GANGER_DESKTOP_MANAGED",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "OPENAI_STT_API_KEY",
  "OPENAI_TTS_API_KEY",
] as const;

export function configurationEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    [...DAEMON_SETTING_ENV_KEYS, ...CONFIG_CONTEXT_ENV_KEYS].map((key) => [key, env[key]]),
  );
}

export function daemonLaunchEnvironment(input: {
  env: NodeJS.ProcessEnv;
  home: string;
  mode: "managed" | "deployment";
  desktopManaged?: boolean;
}): NodeJS.ProcessEnv {
  const env = { ...input.env };
  if (input.mode === "managed") {
    for (const key of DAEMON_SETTING_ENV_KEYS) delete env[key];
  }
  delete env.GANGER_HOST;
  delete env.GANGER_DESKTOP_MANAGED;
  env.GANGER_HOME = input.home;
  if (input.desktopManaged) env.GANGER_DESKTOP_MANAGED = "1";
  return env;
}
