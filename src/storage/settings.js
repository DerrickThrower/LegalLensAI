// User settings (API key, model) backed by chrome.storage.local, with a
// build-time env fallback so developers can run without opening the options
// page. Guarded so it can be imported outside an extension context (tests).

import { DEFAULT_MODEL } from '../llm';

const STORAGE_KEY = 'legalLensSettings';

// Injected by webpack DefinePlugin; empty in production builds without a .env.
const ENV_API_KEY =
  typeof process !== 'undefined' && process.env && process.env.REACT_APP_GEMINI_API_KEY
    ? process.env.REACT_APP_GEMINI_API_KEY
    : '';

export function isExtensionContext() {
  return typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.runtime;
}

export async function getSettings() {
  let stored = {};
  if (isExtensionContext()) {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    stored = data[STORAGE_KEY] || {};
  }
  return {
    provider: stored.provider || 'gemini',
    // `??` not `||`: once the user has saved settings, an empty key means they
    // deliberately cleared it, and must not silently fall back to a key baked
    // in at build time from .env.
    apiKey: stored.apiKey ?? ENV_API_KEY ?? '',
    model: stored.model || DEFAULT_MODEL,
  };
}

export async function saveSettings(partial) {
  if (!isExtensionContext()) {
    throw new Error('Settings can only be saved inside the extension.');
  }
  const current = await getSettings();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

export async function hasApiKey() {
  const settings = await getSettings();
  return Boolean(settings.apiKey);
}
