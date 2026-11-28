import React from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import App from './App.jsx';
import { byId } from './chronicles.js';
import { loadChronicle } from './data.js';
import { loadSettings } from './storage.js';

// Start downloading the chronicle data before React mounts.
const c = new URLSearchParams(location.hash.slice(1)).get('c') || loadSettings().chronicle;
loadChronicle(byId[c] ? c : 'interlude').catch(() => {});

createRoot(document.getElementById('root')).render(<App />);
