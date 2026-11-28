# L2 Monster Map

Interaktywna mapa spawnów potworów Lineage 2 dla kronik od C1 do High Five.

- wybór kroniki: C1, C2, C3, C4, C5, Interlude, Kamael, Hellbound, Gracia 1/2/Final/Epilogue, Freya, High Five
- obszary spawnu na mapie, kolorowane wg poziomu potworów
- kliknięcie w obszar lub lokację pokazuje, jakie potwory się tam respawnują i ile sztuk naraz
- lista potworów z wyszukiwarką i filtrami (poziom, typ, tylko agresywne)
- karta potwora: statystyki, wszystkie miejsca spawnu z liczbą sztuk, przybliżanie mapy do wybranego miejsca
- raid bossy oznaczone na mapie, link do widoku można udostępnić (stan w adresie URL)

## Planer trainu

Zakładka **Planer trainu** służy do planowania zbierania trainów: tank biega i zbiera agresywne moby, a magowie zbijają je AoE.

- parametry: limit celów AoE (domyślnie 16), czas, po którym mob bez uderzenia gubi aggro (domyślnie 30 s), bazowa prędkość tanka (domyślnie 125, czyli 158 z Wind Walk 2) z buffami Wind Walk 1 (+20), Wind Walk 2 (+33) i Song of Wind (+20), zasięg aggro mobów, opcjonalny leash i liczenie mobów pasywnych
- własna trasa rysowana na mapie: aplikacja liczy, ile mobów zbierze się po drodze, ile odepnie się przez zbyt długi bieg (czerwony odcinek trasy), ile zostanie w trainie, ile castów AoE trzeba oraz EXP/SP i łączne HP
- "Najlepsze miejsca na train": automatycznie wyznaczone trasy z największą liczbą mobów dla wybranego zakresu poziomów
- piętra lochów są rozdzielane po wysokości (Z), więc moby z innego piętra nie są doliczane

Liczby są szacunkowe: moby są rozłożone równomiernie w obszarze swojego spawnu.

## Uruchomienie

```bash
npm install
npm run dev
```

Build produkcyjny: `npm run build` (wynik w `dist/`).

## Stack

React 18, Vite, Leaflet (`CRS.Simple` z obrazem mapy jako tłem). Dane są statycznymi plikami JSON w `public/data/`, jeden na kronikę.

Projekt fanowski, niezwiązany z NCSoft.
