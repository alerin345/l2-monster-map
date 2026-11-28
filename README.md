# L2 Monster Map

Interaktywna mapa spawnów potworów Lineage 2 dla kronik od C1 do High Five.

- wybór kroniki: C1, C2, C3, C4, C5, Interlude, Kamael, Hellbound, Gracia 1/2/Final/Epilogue, Freya, High Five
- obszary spawnu na mapie, kolorowane wg poziomu potworów
- kliknięcie w obszar lub lokację pokazuje, jakie potwory się tam respawnują i ile sztuk naraz
- lista potworów z wyszukiwarką i filtrami (poziom, typ, tylko agresywne)
- karta potwora: statystyki, wszystkie miejsca spawnu z liczbą sztuk, przybliżanie mapy do wybranego miejsca
- raid bossy oznaczone na mapie, link do widoku można udostępnić (stan w adresie URL)

## Uruchomienie

```bash
npm install
npm run dev
```

Build produkcyjny: `npm run build` (wynik w `dist/`).

## Stack

React 18, Vite, Leaflet (`CRS.Simple` z obrazem mapy jako tłem). Dane są statycznymi plikami JSON w `public/data/`, jeden na kronikę.

Projekt fanowski, niezwiązany z NCSoft.
