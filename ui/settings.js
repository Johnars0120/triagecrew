// BYOK settings UI. Profiles (including the key) live in origin-scoped
// localStorage and are user-deletable. Spec MVP 0.3 §4.

import { ROUTER_PRESETS } from '../runtime/llm-client.js';

const STORAGE_KEY = 'triagecrew.settings.v1';

export function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? { mode: 'demo' };
  } catch {
    return { mode: 'demo' };
  }
}

export function saveSettings(settings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

export function renderSettings(container, onChange) {
  const settings = loadSettings();
  container.innerHTML = `
    <div class="settings-grid">
      <div class="row" role="radiogroup" aria-label="Inference mode">
        <label><input type="radio" name="mode" value="demo"> Demo (no key)</label>
        <label><input type="radio" name="mode" value="byok"> BYOK</label>
      </div>
      <div class="byok-fields">
        <label>Router preset
          <select id="preset">
            ${Object.entries(ROUTER_PRESETS)
              .map(([key, p]) => `<option value="${key}">${p.label}</option>`)
              .join('')}
          </select>
        </label>
        <label>Base URL <input id="base-url" type="url" spellcheck="false" placeholder="https://api.openai.com/v1"></label>
        <label>Model <input id="model" type="text" spellcheck="false" placeholder="gpt-4o-mini"></label>
        <label>API key <input id="api-key" type="password" autocomplete="off" placeholder="sk-…"></label>
        <p class="hint">Stored only in this browser's localStorage; sent only to your
          chosen router. <button type="button" id="forget-key" class="ghost">Forget key</button></p>
      </div>
    </div>`;

  const modeRadios = container.querySelectorAll('input[name="mode"]');
  const byokFields = container.querySelector('.byok-fields');
  const preset = container.querySelector('#preset');
  const baseUrl = container.querySelector('#base-url');
  const model = container.querySelector('#model');
  const apiKey = container.querySelector('#api-key');

  const apply = () => {
    for (const radio of modeRadios) radio.checked = radio.value === settings.mode;
    byokFields.style.display = settings.mode === 'byok' ? '' : 'none';
    preset.value = settings.preset ?? 'openai';
    baseUrl.value = settings.baseUrl ?? '';
    model.value = settings.model ?? '';
    apiKey.value = settings.apiKey ?? '';
  };

  const commit = () => {
    settings.mode = container.querySelector('input[name="mode"]:checked')?.value ?? 'demo';
    settings.preset = preset.value;
    settings.baseUrl = baseUrl.value.trim();
    settings.model = model.value.trim();
    settings.apiKey = apiKey.value.trim();
    // Switching to BYOK with empty fields keeps the selected preset defaults
    // instead of silently flipping the dropdown to "custom".
    const p = ROUTER_PRESETS[settings.preset];
    if (settings.mode === 'byok' && p && settings.preset !== 'custom' && !settings.baseUrl) {
      settings.baseUrl = p.baseUrl;
      if (!settings.model && p.model) settings.model = p.model;
    } else if (p && settings.preset !== 'custom' && settings.baseUrl !== p.baseUrl) {
      settings.preset = 'custom';
    }
    saveSettings(settings);
    apply();
    onChange(settings);
  };

  preset.addEventListener('change', () => {
    const p = ROUTER_PRESETS[preset.value];
    if (p.baseUrl) baseUrl.value = p.baseUrl;
    if (p.model) model.value = p.model;
    commit();
  });
  for (const el of [...modeRadios, baseUrl, model, apiKey]) {
    el.addEventListener('change', commit);
  }
  container.querySelector('#forget-key').addEventListener('click', () => {
    apiKey.value = '';
    commit();
  });

  apply();
  return settings;
}
