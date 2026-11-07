import type { Actor, Address, CatalogItem, Provider } from "@bp/contracts";

/**
 * Deterministic FICTIONAL seed. Providers, people, places and products are invented;
 * addresses are test fixtures. Prices are integer minor units (USD cents).
 */
export const PROVIDERS: Provider[] = [
  {
    id: "a1f2c3d4-0000-4000-8000-000000000001",
    name: "Harbor Cellars (fictional)",
    confirmationMode: "AUTO",
  },
  {
    id: "a1f2c3d4-0000-4000-8000-000000000002",
    name: "Gaslamp Mixers (fictional)",
    confirmationMode: "AUTO",
  },
  { id: "a1f2c3d4-0000-4000-8000-000000000003", name: "Independent Bartender 1", confirmationMode: "MANUAL" },
  { id: "a1f2c3d4-0000-4000-8000-000000000004", name: "Event Company 1", confirmationMode: "MANUAL" },
  {
    id: "a1f2c3d4-0000-4000-8000-000000000005",
    name: "Coastal Sound DJ (fictional)",
    confirmationMode: "AUTO",
  },
];

const [harbor, gaslamp, bartender, eventCo, dj] = PROVIDERS.map((p) => p.id) as [
  string,
  string,
  string,
  string,
  string,
];
const usd = (minorUnits: number) => ({ currency: "USD", minorUnits });

export const ITEM = {
  sparkling: "c0000000-0000-4000-8000-000000000101",
  tequila: "c0000000-0000-4000-8000-000000000102",
  tonic: "c0000000-0000-4000-8000-000000000103",
  ice: "c0000000-0000-4000-8000-000000000104",
  champagne: "c0000000-0000-4000-8000-000000000105",
  cava: "c0000000-0000-4000-8000-000000000106",
  bartender: "c0000000-0000-4000-8000-000000000201",
  dj: "c0000000-0000-4000-8000-000000000202",
  barCart: "c0000000-0000-4000-8000-000000000301",
  rooftop: "c0000000-0000-4000-8000-000000000401",
  dinner: "c0000000-0000-4000-8000-000000000402",
} as const;

export const CATALOG: CatalogItem[] = [
  {
    id: ITEM.sparkling,
    kind: "PRODUCT",
    title: "Sparkling Rosé, 750 ml",
    description: "Dry, bright and chilled on arrival.",
    providerId: harbor,
    price: usd(3200),
    priceUnit: "UNIT",
    available: 40,
  },
  {
    id: ITEM.tequila,
    kind: "PRODUCT",
    title: "Reserve Tequila Añejo",
    description: "Aged agave spirit for sipping or premium cocktails.",
    providerId: harbor,
    price: usd(6899),
    priceUnit: "UNIT",
    available: 6,
  },
  {
    id: ITEM.tonic,
    kind: "PRODUCT",
    title: "Craft Tonic Sampler (6)",
    description: "Six small-batch tonics: classic, citrus, floral and more.",
    providerId: gaslamp,
    price: usd(1850),
    priceUnit: "UNIT",
    available: 25,
  },
  {
    id: ITEM.ice,
    kind: "PRODUCT",
    title: "Clear Ice Cubes, 10 lb",
    description: "Slow-melting clear ice, delivered in an insulated bag.",
    providerId: gaslamp,
    price: usd(900),
    priceUnit: "UNIT",
    available: 60,
  },
  {
    id: ITEM.champagne,
    kind: "PRODUCT",
    title: "Vintage Champagne Magnum",
    description: "A celebration bottle. Currently sold out.",
    providerId: harbor,
    price: usd(21000),
    priceUnit: "UNIT",
    available: 0,
  },
  {
    id: ITEM.cava,
    kind: "PRODUCT",
    title: "Brut Cava, 750 ml",
    description: "Crisp traditional-method sparkling wine.",
    providerId: harbor,
    price: usd(2800),
    priceUnit: "UNIT",
    available: 24,
  },
  {
    id: ITEM.bartender,
    kind: "SERVICE",
    title: "Mixologist, hourly",
    description: "Professional mixologist with bar tools. Priced per hour.",
    providerId: bartender,
    price: usd(7500),
    priceUnit: "HOUR",
    available: null,
  },
  {
    id: ITEM.dj,
    kind: "SERVICE",
    title: "DJ with sound system",
    description: "DJ set with speakers and lights. Priced per hour.",
    providerId: dj,
    price: usd(15000),
    priceUnit: "HOUR",
    available: null,
  },
  {
    id: ITEM.barCart,
    kind: "RENTAL",
    title: "Mobile bar cart",
    description: "Brass-and-black mobile bar, delivered and collected.",
    providerId: eventCo,
    price: usd(25000),
    priceUnit: "UNIT",
    available: 3,
  },
  {
    id: ITEM.rooftop,
    kind: "PACKAGE",
    title: "Rooftop Night for 30",
    description: "Bartender, bubbles, ice, mixers and DJ for a 4-hour rooftop party.",
    providerId: eventCo,
    price: usd(249000),
    priceUnit: "FROM",
    available: null,
  },
  {
    id: ITEM.dinner,
    kind: "PACKAGE",
    title: "Intimate Dinner for 12",
    description: "Wine pairing and a bartender for a 3-hour private dinner.",
    providerId: eventCo,
    price: usd(119000),
    priceUnit: "FROM",
    available: null,
  },
];

/**
 * Curated "similar item" lists for the substitution suggester (Panther AI stand-in). Fictional and
 * deterministic; the suggester still checks provider, kind and live stock.
 */
export const SIMILAR_ITEMS: Record<string, readonly string[]> = {
  [ITEM.sparkling]: [ITEM.cava, ITEM.champagne],
  [ITEM.champagne]: [ITEM.cava, ITEM.sparkling],
  [ITEM.cava]: [ITEM.sparkling, ITEM.champagne],
};

export const SEED_ADDRESSES: Address[] = [
  {
    id: "d0000000-0000-4000-8000-000000000001",
    label: "Home (test)",
    line1: "100 Test Fixture Way",
    city: "San Diego",
    postalCode: "92101",
    deliveryNotes: "Fictional test address",
  },
];

export const ESTIMATOR_REFS = {
  bartender: ITEM.bartender,
  dj: ITEM.dj,
  sparkling: ITEM.sparkling,
  ice: ITEM.ice,
  tonic: ITEM.tonic,
  barCart: ITEM.barCart,
};

/** Packages expand to concrete draft items so they can be edited in the event wizard. */
export const PACKAGE_TEMPLATES: Record<
  string,
  { guestCount: number; durationHours: number; dj: boolean; venue?: string; title: string }
> = {
  [ITEM.rooftop]: { guestCount: 30, durationHours: 4, dj: true, venue: "Rooftop", title: "Rooftop Night" },
  [ITEM.dinner]: { guestCount: 12, durationHours: 3, dj: false, title: "Intimate Dinner" },
};

/** Fictional demo actors from docs/10 "Demo actors". Ids are fixed so tests and links stay stable. */
export const ACTOR = {
  customerA: "e0000000-0000-4000-8000-000000000001",
  partnerHarbor: "e0000000-0000-4000-8000-000000000002",
  partnerGaslamp: "e0000000-0000-4000-8000-000000000003",
  bartender1: "e0000000-0000-4000-8000-000000000004",
  driverA: "e0000000-0000-4000-8000-000000000005",
  driverB: "e0000000-0000-4000-8000-000000000006",
  dispatcher: "e0000000-0000-4000-8000-000000000007",
  support: "e0000000-0000-4000-8000-000000000008",
  orgAdmin: "e0000000-0000-4000-8000-000000000009",
  partnerEventCo: "e0000000-0000-4000-8000-00000000000a",
  djCoastal: "e0000000-0000-4000-8000-00000000000b",
} as const;

export const ACTORS: Actor[] = [
  { id: ACTOR.customerA, name: "Customer A", role: "CUSTOMER", organizationId: null },
  {
    id: ACTOR.partnerHarbor,
    name: "Partner Store 1 · Harbor Cellars",
    role: "PARTNER_STAFF",
    organizationId: harbor,
  },
  {
    id: ACTOR.partnerGaslamp,
    name: "Partner Store 2 · Gaslamp Mixers",
    role: "PARTNER_STAFF",
    organizationId: gaslamp,
  },
  { id: ACTOR.bartender1, name: "Independent Bartender 1", role: "PROFESSIONAL", organizationId: bartender },
  { id: ACTOR.driverA, name: "Driver A", role: "DRIVER", organizationId: null },
  { id: ACTOR.driverB, name: "Driver B", role: "DRIVER", organizationId: null },
  { id: ACTOR.dispatcher, name: "Dispatcher", role: "DISPATCHER", organizationId: null },
  { id: ACTOR.support, name: "Support Agent", role: "SUPPORT_AGENT", organizationId: null },
  { id: ACTOR.orgAdmin, name: "Org Admin", role: "ORG_ADMIN", organizationId: null },
  // ADR-027 rule 3: every provider that sells something has someone to work its orders.
  {
    id: ACTOR.partnerEventCo,
    name: "Partner Store 3 · Event Company 1",
    role: "PARTNER_STAFF",
    organizationId: eventCo,
  },
  { id: ACTOR.djCoastal, name: "Coastal Sound DJ", role: "PROFESSIONAL", organizationId: dj },
];
