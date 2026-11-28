// World map images. Calibration: pixel = zero + gameCoord * 0.005
// (1 map pixel = 200 game units).
const IMG = "/maps/";

const MAPS = {
  c4: { img: IMG + 'c4.jpg', w: 1812, h: 2620, zx: 655, zy: 1303 },
  interlude: { img: IMG + 'interlude.jpg', w: 1812, h: 2620, zx: 655, zy: 1303 },
  kamael: { img: IMG + 'kamael.jpg', w: 1812, h: 2620, zx: 655, zy: 1303 },
  // freya.jpg = 818px Gracia strip on the left + the Gracia Final map
  freya: { img: IMG + 'freya.jpg', w: 2796, h: 2620, zx: 1627, zy: 1303 },
};

export const SCALE = 0.005;

// C1-C3 use the C4 map: the C1 map image is cropped and misses the orc and dwarf lands,
// which already existed in C1.
export const CHRONICLES = [
  { id: 'c1', name: 'C1: Harbingers of War', map: MAPS.c4 },
  { id: 'c2', name: 'C2: Age of Splendor', map: MAPS.c4 },
  { id: 'c3', name: 'C3: Rise of Darkness', map: MAPS.c4 },
  { id: 'c4', name: 'C4: Scions of Destiny', map: MAPS.c4 },
  { id: 'c5', name: 'C5: Oath of Blood', map: MAPS.interlude },
  { id: 'interlude', name: 'Interlude', map: MAPS.interlude },
  { id: 'kamael', name: 'Kamael', map: MAPS.kamael },
  { id: 'hellbound', name: 'Hellbound', map: MAPS.kamael },
  { id: 'gracia1', name: 'Gracia Part 1', map: MAPS.freya },
  { id: 'gracia2', name: 'Gracia Part 2', map: MAPS.freya },
  { id: 'gracia-final', name: 'Gracia Final', map: MAPS.freya },
  { id: 'gracia-epilogue', name: 'Gracia Epilogue', map: MAPS.freya },
  { id: 'freya', name: 'Freya', map: MAPS.freya },
  { id: 'hi-five', name: 'High Five', map: MAPS.freya },
];

export const byId = Object.fromEntries(CHRONICLES.map((c) => [c.id, c]));

