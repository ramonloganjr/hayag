/** Regions as defined by the Philippine Statistics Authority (PSGC two-digit codes). */
export const REGIONS = [
  { code: '13', short: 'NCR', name: 'National Capital Region' },
  { code: '14', short: 'CAR', name: 'Cordillera Administrative Region' },
  { code: '01', short: 'Region I', name: 'Ilocos Region' },
  { code: '02', short: 'Region II', name: 'Cagayan Valley' },
  { code: '03', short: 'Region III', name: 'Central Luzon' },
  { code: '04', short: 'Region IV-A', name: 'Calabarzon' },
  { code: '17', short: 'Region IV-B', name: 'Mimaropa' },
  { code: '05', short: 'Region V', name: 'Bicol Region' },
  { code: '06', short: 'Region VI', name: 'Western Visayas' },
  { code: '18', short: 'NIR', name: 'Negros Island Region' },
  { code: '07', short: 'Region VII', name: 'Central Visayas' },
  { code: '08', short: 'Region VIII', name: 'Eastern Visayas' },
  { code: '09', short: 'Region IX', name: 'Zamboanga Peninsula' },
  { code: '10', short: 'Region X', name: 'Northern Mindanao' },
  { code: '11', short: 'Region XI', name: 'Davao Region' },
  { code: '12', short: 'Region XII', name: 'Soccsksargen' },
  { code: '16', short: 'Region XIII', name: 'Caraga' },
  { code: '19', short: 'BARMM', name: 'Bangsamoro Autonomous Region in Muslim Mindanao' },
] as const;
export type RegionCode = (typeof REGIONS)[number]['code'];
export const regionByCode = new Map<string, (typeof REGIONS)[number]>(REGIONS.map((r) => [r.code, r]));

/** Contracts run by the national office rather than a region. */
export const CENTRAL_OFFICE = '00';

export function regionCodeOf(label: string | null | undefined): string | null {
  if (!label) return null;
  const s = label.trim().toLowerCase();
  if (s === 'central office') return CENTRAL_OFFICE;
  return REGIONS.find((r) => r.name.toLowerCase() === s || r.short.toLowerCase() === s)?.code ?? null;
}

export const regionLabel = (code: string | null | undefined) =>
  code === CENTRAL_OFFICE ? 'Central Office' : (regionByCode.get(code ?? '')?.name ?? 'Region not stated');

/** Provinces and independent cities to regions, after the 2024 creation of the Negros Island Region. */
const PROVINCES: Record<string, string> = Object.fromEntries(
  (
    [
      [
        '13',
        'Metro Manila,Taguig–Pateros,Caloocan,Las Piñas,Makati,Malabon,Mandaluyong,Manila,Marikina,Muntinlupa,Navotas,Parañaque,Pasay,Pasig,Pateros,Quezon City,San Juan,Taguig,Valenzuela',
      ],
      ['14', 'Abra,Apayao,Benguet,Ifugao,Kalinga,Mountain Province,Baguio,Tabuk'],
      ['01', 'Ilocos Norte,Ilocos Sur,La Union,Pangasinan,Dagupan,Laoag,Vigan,Candon,Batac,Alaminos,San Carlos (Pangasinan),Urdaneta'],
      ['02', 'Batanes,Cagayan,Isabela,Nueva Vizcaya,Quirino,Santiago,Tuguegarao,Cauayan,Ilagan'],
      ['03', 'Aurora,Bataan,Bulacan,Nueva Ecija,Pampanga,Tarlac,Zambales,Angeles City,Angeles,Olongapo,San Jose del Monte,Cabanatuan,Malolos,Balanga'],
      ['04', 'Batangas,Cavite,Laguna,Quezon,Rizal,Lucena,Antipolo,Biñan,Calamba,Santa Rosa,Bacoor,Dasmariñas,Imus,General Trias,Lipa,Batangas City'],
      ['17', 'Marinduque,Occidental Mindoro,Oriental Mindoro,Palawan,Romblon,Puerto Princesa,Calapan'],
      ['05', 'Albay,Camarines Norte,Camarines Sur,Catanduanes,Masbate,Sorsogon,Naga,Legazpi,Iriga'],
      ['06', 'Aklan,Antique,Capiz,Guimaras,Iloilo,Iloilo City,Roxas'],
      ['18', 'Negros Occidental,Negros Oriental,Siquijor,Bacolod'],
      ['07', 'Bohol,Cebu,Cebu City,Lapu-Lapu City,Lapu-Lapu,Mandaue'],
      ['08', 'Biliran,Eastern Samar,Leyte,Northern Samar,Samar,Southern Leyte,Ormoc,Tacloban'],
      ['09', 'Zamboanga del Norte,Zamboanga del Sur,Zamboanga Sibugay,Zamboanga City,Isabela City,Sulu,Dapitan,Dipolog,Pagadian'],
      ['10', 'Bukidnon,Camiguin,Lanao del Norte,Misamis Occidental,Misamis Oriental,Cagayan de Oro,Iligan'],
      ['11', 'Davao de Oro,Davao del Norte,Davao del Sur,Davao Occidental,Davao Oriental,Davao City'],
      ['12', 'Cotabato,Sarangani,South Cotabato,Sultan Kudarat,General Santos,Koronadal'],
      ['16', 'Agusan del Norte,Agusan del Sur,Dinagat Islands,Surigao del Norte,Surigao del Sur,Butuan,Surigao City'],
      ['19', 'Basilan,Lanao del Sur,Maguindanao del Norte,Maguindanao del Sur,Tawi-Tawi,Cotabato City,Marawi'],
    ] as const
  ).flatMap(([code, names]) => names.split(',').map((n) => [n.toLowerCase(), code])),
);

export const regionOfPlace = (name: string): string | null => {
  const s = name.toLowerCase().trim();
  return PROVINCES[s] ?? PROVINCES[s.replace(/ city$/, '')] ?? null;
};
