// Options page logic. Deliberately React-free — it's a tiny form.

import { getSettings, saveSettings } from '../storage/settings';
import { SUPPORTED_MODELS } from '../llm';

const apiKeyInput = document.getElementById('apiKey');
const modelSelect = document.getElementById('model');
const saveButton = document.getElementById('save');
const status = document.getElementById('status');

function setStatus(text, ok) {
  status.textContent = text;
  status.className = ok ? 'ok' : 'err';
}

async function init() {
  for (const model of SUPPORTED_MODELS) {
    const option = document.createElement('option');
    option.value = model.id;
    option.textContent = model.label;
    modelSelect.appendChild(option);
  }

  const settings = await getSettings();
  apiKeyInput.value = settings.apiKey || '';
  modelSelect.value = settings.model;
}

saveButton.addEventListener('click', async () => {
  try {
    await saveSettings({
      apiKey: apiKeyInput.value.trim(),
      model: modelSelect.value,
    });
    setStatus('Settings saved.', true);
  } catch (err) {
    setStatus(`Could not save: ${err.message}`, false);
  }
});

init().catch((err) => setStatus(`Could not load settings: ${err.message}`, false));
