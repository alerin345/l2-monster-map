# L2 Monster Map

Interaktywna mapa spawnów potworów Lineage 2 dla kronik od C1 do High Five.

- wybór kroniki: C1, C2, C3, C4, C5, Interlude, Kamael, Hellbound, Gracia 1/2/Final/Epilogue, Freya, High Five
- obszary spawnu na mapie, kolorowane wg poziomu potworów
- kliknięcie w obszar lub lokację pokazuje, jakie potwory się tam respawnują i ile sztuk naraz
- lista potworów z wyszukiwarką i filtrami (poziom, prędkość biegu, typ, tylko agresywne); domyślnie widoczne są tylko zwykłe potwory
- karta potwora: prędkość biegu i chodu oraz skille z opisami
- karta potwora: statystyki, wszystkie miejsca spawnu z liczbą sztuk, przybliżanie mapy do wybranego miejsca
- kliknięcie w punkt lub obszar pokazuje też sumę: liczbę mobów, poziomy, EXP, SP i HP
- **Teren z geodaty**: prawdziwy kształt terenu z góry (cieniowana rzeźba z geodaty L2J High Five: góry, doliny, woda, mury, drogi) jako warstwa pod spawnami, z regulacją krycia
- **Widok 3D** widocznego fragmentu mapy: domyślnie z góry, prawdziwa wysokość terenu z geodaty (lub płaska mapa rysunkowa), obszary spawnu na swojej wysokości (Z), więc widać piętra lochów i wieże; przesuwanie, obrót, pochylenie, zoom, przesadzenie wysokości i przezroczystość podłoża
- raid bossy oznaczone na mapie, link do widoku można udostępnić (stan w adresie URL)
- **Teleporty**: przycisk obok „Warstwy” otwiera listę gatekeeperów wybranej kroniki z celami i cenami (adena, opcjonalnie teleporty Noblesse); podatek zamku do ustawienia (domyślnie 0%, zapamiętywany); wyszukiwarka po mieście, gatekeeperze lub celu pokazuje, skąd najtaniej dolecieć; cel można pokazać na mapie. Dane z L2J Mobius (C1, C4, Interlude, Gracia Epilogue, High Five); pozostałe kroniki biorą najbliższe dane bez miejsc, których jeszcze nie ma (łowiska bez spawnów w danej kronice, Heine w C2); teleporty Noblesse są dopiero od C3 i tylko u gatekeeperów, których menu je ma

## Planer trainu

Zakładka **Planer trainu** służy do planowania pullowania: puller (tank, warrior, orc shaman…) zbiera moby, a magowie zbijają je AoE.

- agresywne moby w zasięgu aggro same idą za pullerem; pasywne puller musi uderzyć (zasięg zaczepiania i czas na jednego moba są ustawiane)
- mob odpina się, jeśli biegnie za pullerem dłużej niż ustawiony czas od zebrania (domyślnie 30 s), więc liczy się tylko to, co zebrano w ostatnich sekundach pulla
- prędkość pullera: bazowa 125 + Wind Walk 2 (+33) = 158 domyślnie; do wyboru Wind Walk 1 (+20) i Song of Wind (+20)
- **Generuj najlepszy train**: szuka trasy z największą liczbą mobów w trainie (beam search z najgęstszych miejsc), także tylko w widocznym fragmencie mapy albo tylko w zaznaczonych obszarach
- zaznaczanie obszarów spawnu: klik zaznacza jeden obszar, Ctrl+klik (Cmd na Macu) dodaje lub usuwa kolejne; w planerze klik w obszar nie przełącza zakładki
- własna trasa rysowana na mapie: zebrane, odpięte (czerwony odcinek), zostające w trainie, casty AoE przy limicie celów (domyślnie 16), EXP/SP, HP
- lista "Najlepsze miejsca na train" dla wybranego zakresu poziomów
- piętra lochów rozdzielane po wysokości (Z)
- kronika, zakres poziomów i ustawienia pulla/AoE są zapamiętywane w przeglądarce; ustawienia pulla/AoE można przywrócić do domyślnych

Liczby są szacunkowe: moby są rozłożone równomiernie w obszarze swojego spawnu.

## Uruchomienie

```bash
npm install
npm run dev
```

Build produkcyjny: `npm run build` (wynik w `dist/`).

## Dane terenu

Warstwa terenu i wysokości w 3D są generowane lokalnie z geodaty L2J High Five (pliki `XX_YY.l2j` lub `XX_YY.l2d`) do `public/geo/`: obrazy rzeźby (`hi`, `lo`) i wysokości (`h`). Surowa geodata nie jest w repozytorium.

## Stack

React 18, Vite, Leaflet (`CRS.Simple` z obrazem mapy jako tłem), three.js w widoku 3D (ładowany dopiero po otwarciu widoku). Dane są statycznymi plikami JSON w `public/data/`, jeden na kronikę.

Projekt fanowski, niezwiązany z NCSoft.
