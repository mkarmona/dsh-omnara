import { CONFIG_FALLBACKS, Config, readLiveConfigValue } from '../../src/config.js';
import type { Config as ConfigType, LiveConfig } from '../../src/config.js';

/**
 * Materialize the boot-time plain-string URL snapshot from a live config value
 * while preserving every other field (including live `.volatile()` refs).
 */
export function plainUrlConfig(config: LiveConfig): ConfigType {
  const apiBaseUrl = readLiveConfigValue(config.apiBaseUrl) ?? CONFIG_FALLBACKS.apiBaseUrl;
  const issuerUrl = readLiveConfigValue(config.issuerUrl) ?? CONFIG_FALLBACKS.issuerUrl;
  return { ...config, apiBaseUrl, issuerUrl } as ConfigType;
}

/** Build schema-validated test config with plain boot-time URL strings. */
export function testConfig(overrides: Record<string, unknown> = {}): ConfigType {
  return plainUrlConfig(Config(overrides as never) as unknown as LiveConfig);
}
