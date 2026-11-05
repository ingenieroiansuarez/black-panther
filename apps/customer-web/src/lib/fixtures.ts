/**
 * Deterministic FICTIONAL seed data for the M1 customer-web slice.
 * Providers, people and products are invented; prices are integer minor units (USD cents).
 * This moves behind the simulator-api in M4 (ADR-003); the shapes follow contracts/openapi.yaml.
 */

export type ItemKind = "PRODUCT" | "SERVICE" | "RENTAL" | "PACKAGE" | "CUSTOM";

export interface Provider {
  id: string;
  name: string;
}

export interface CatalogItem {
  id: string;
  kind: ItemKind;
  title: string;
  providerId: string;
  priceMinor: number;
  /** "unit" price or "hour" rate */
  priceUnit: "unit" | "hour" | "from";
  inStock: boolean;
}

export const providers: Record<string, Provider> = {
  "a1f2c3d4-0000-4000-8000-000000000001": {
    id: "a1f2c3d4-0000-4000-8000-000000000001",
    name: "Harbor Cellars (fictional)",
  },
  "a1f2c3d4-0000-4000-8000-000000000002": {
    id: "a1f2c3d4-0000-4000-8000-000000000002",
    name: "Gaslamp Mixers (fictional)",
  },
  "a1f2c3d4-0000-4000-8000-000000000003": {
    id: "a1f2c3d4-0000-4000-8000-000000000003",
    name: "Independent Bartender 1",
  },
  "a1f2c3d4-0000-4000-8000-000000000004": {
    id: "a1f2c3d4-0000-4000-8000-000000000004",
    name: "Event Company 1",
  },
  "a1f2c3d4-0000-4000-8000-000000000005": {
    id: "a1f2c3d4-0000-4000-8000-000000000005",
    name: "Coastal Sound DJ (fictional)",
  },
};

const [harbor, gaslamp, bartender, eventCo, dj] = Object.keys(providers) as [
  string,
  string,
  string,
  string,
  string,
];

export const catalog: CatalogItem[] = [
  {
    id: "c0000000-0000-4000-8000-000000000101",
    kind: "PRODUCT",
    title: "Sparkling Rosé, 750 ml",
    providerId: harbor,
    priceMinor: 3200,
    priceUnit: "unit",
    inStock: true,
  },
  {
    id: "c0000000-0000-4000-8000-000000000102",
    kind: "PRODUCT",
    title: "Reserve Tequila Añejo",
    providerId: harbor,
    priceMinor: 6899,
    priceUnit: "unit",
    inStock: true,
  },
  {
    id: "c0000000-0000-4000-8000-000000000103",
    kind: "PRODUCT",
    title: "Craft Tonic Sampler (6)",
    providerId: gaslamp,
    priceMinor: 1850,
    priceUnit: "unit",
    inStock: true,
  },
  {
    id: "c0000000-0000-4000-8000-000000000104",
    kind: "PRODUCT",
    title: "Clear Ice Cubes, 10 lb",
    providerId: gaslamp,
    priceMinor: 900,
    priceUnit: "unit",
    inStock: true,
  },
  {
    id: "c0000000-0000-4000-8000-000000000105",
    kind: "PRODUCT",
    title: "Vintage Champagne Magnum",
    providerId: harbor,
    priceMinor: 21000,
    priceUnit: "unit",
    inStock: false,
  },
  {
    id: "c0000000-0000-4000-8000-000000000201",
    kind: "SERVICE",
    title: "Mixologist, 4-hour set",
    providerId: bartender,
    priceMinor: 7500,
    priceUnit: "hour",
    inStock: true,
  },
  {
    id: "c0000000-0000-4000-8000-000000000202",
    kind: "SERVICE",
    title: "DJ with sound system",
    providerId: dj,
    priceMinor: 15000,
    priceUnit: "hour",
    inStock: true,
  },
  {
    id: "c0000000-0000-4000-8000-000000000301",
    kind: "RENTAL",
    title: "Mobile bar cart",
    providerId: eventCo,
    priceMinor: 25000,
    priceUnit: "unit",
    inStock: true,
  },
  {
    id: "c0000000-0000-4000-8000-000000000401",
    kind: "PACKAGE",
    title: "Rooftop Night for 30",
    providerId: eventCo,
    priceMinor: 249000,
    priceUnit: "from",
    inStock: true,
  },
  {
    id: "c0000000-0000-4000-8000-000000000402",
    kind: "PACKAGE",
    title: "Intimate Dinner for 12",
    providerId: eventCo,
    priceMinor: 119000,
    priceUnit: "from",
    inStock: true,
  },
];

export const itemsByKind = (...kinds: ItemKind[]) => catalog.filter((i) => kinds.includes(i.kind));
export const findItem = (id: string) => catalog.find((i) => i.id === id);

/**
 * Deterministic Panther AI demo proposal (no model is called in M1).
 * Item references point at catalog ids so the proposal can be added to the cart.
 */
export const demoProposal = {
  summary: "Rooftop birthday · 30 guests · Saturday 8–12 pm · America/Los_Angeles",
  lines: [
    { id: "c0000000-0000-4000-8000-000000000201", quantity: 4, detail: "4 hours" },
    { id: "c0000000-0000-4000-8000-000000000101", quantity: 6, detail: "6 bottles" },
    { id: "c0000000-0000-4000-8000-000000000104", quantity: 3, detail: "30 lb" },
    { id: "c0000000-0000-4000-8000-000000000202", quantity: 4, detail: "4 hours" },
  ],
  assumptions: [
    "Venue has a power outlet for the DJ",
    "About 2 drinks per guest per hour",
    "Guests are 21+ (verified at delivery in production)",
  ],
};
