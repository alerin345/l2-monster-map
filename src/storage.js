// Settings kept between visits: chronicle, level range and train (AoE) settings.
const KEY = 'l2mm:settings';

export function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}

export function saveSettings(patch) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadSettings(), ...patch }));
  } catch {
    // storage full or disabled: settings just are not remembered
  }
}
