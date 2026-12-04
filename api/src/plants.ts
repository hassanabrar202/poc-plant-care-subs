// Demo data. The free plan sees 3 plants; Plus sees the whole garden and the weekly jobs.
export interface Plant {
  id: string;
  name: string;
  where: string;
  job: string;
  due: string;
  plus: boolean;
}

export const PLANTS: Plant[] = [
  { id: 'p1', name: 'Tomato "Gardener\'s Delight"', where: 'Greenhouse', job: 'Water at the base, 2 litres', due: 'Today', plus: false },
  { id: 'p2', name: 'English lavender', where: 'Front border', job: 'Trim spent flower stems', due: 'Tomorrow', plus: false },
  { id: 'p3', name: 'Climbing rose', where: 'South fence', job: 'Tie in new shoots', due: 'Sat', plus: false },
  { id: 'p4', name: 'Hydrangea', where: 'Shady corner', job: 'Mulch with leaf mould', due: 'Sat', plus: true },
  { id: 'p5', name: 'Apple "Discovery"', where: 'Back lawn', job: 'Winter prune: open the centre', due: 'Sun', plus: true },
  { id: 'p6', name: 'Sweet peas', where: 'Cold frame', job: 'Pinch out the tips', due: 'Mon', plus: true },
  { id: 'p7', name: 'Raspberry canes', where: 'Veg bed 2', job: 'Cut old canes to the ground', due: 'Tue', plus: true },
  { id: 'p8', name: 'Box hedge', where: 'Path edge', job: 'Check for blight after rain', due: 'Wed', plus: true },
];

export const FREE_LIMIT = 3;
