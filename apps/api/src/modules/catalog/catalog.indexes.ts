import type { Db, IndexSpecification } from 'mongodb';

export interface IndexDefinition {
  key: IndexSpecification;
  unique?: boolean;
  name?: string;
}

/**
 * Index definitions per DATABASE_DESIGN.md §4.4–4.8. The departure seat array
 * has only single-array-field indexes (no compound multikey over two seat paths).
 */
export const CATALOG_INDEX_SPECS: Readonly<Record<string, readonly IndexDefinition[]>> = {
  stations: [
    { key: { code: 1 }, unique: true, name: 'station_code_unique' },
    { key: { name: 1 }, name: 'station_name' },
  ],
  trains: [
    { key: { number: 1 }, unique: true, name: 'train_number_unique' },
    { key: { active: 1 }, name: 'train_active' },
    { key: { createdBy: 1 }, name: 'train_created_by' },
  ],
  routes: [
    { key: { code: 1 }, unique: true, name: 'route_code_unique' },
    { key: { 'stops.stationId': 1 }, name: 'route_stops_station' },
    { key: { createdBy: 1 }, name: 'route_created_by' },
  ],
  schedules: [
    { key: { trainId: 1 }, name: 'schedule_train' },
    { key: { routeId: 1 }, name: 'schedule_route' },
    { key: { active: 1, validTo: 1 }, name: 'schedule_active_valid_to' },
    { key: { createdBy: 1 }, name: 'schedule_created_by' },
  ],
  departures: [
    {
      key: { scheduleId: 1, serviceDate: 1 },
      unique: true,
      name: 'departure_schedule_date_unique',
    },
    { key: { departureAt: 1, status: 1 }, name: 'departure_time_status' },
    { key: { trainId: 1, serviceDate: 1 }, name: 'departure_train_date' },
    { key: { routeId: 1, serviceDate: 1 }, name: 'departure_route_date' },
    { key: { 'seats.holdExpiresAt': 1 }, name: 'departure_seats_hold_expiry' },
  ],
};

export async function ensureCatalogIndexes(db: Db): Promise<void> {
  for (const [collectionName, definitions] of Object.entries(CATALOG_INDEX_SPECS)) {
    const collection = db.collection(collectionName);
    for (const definition of definitions) {
      const options: { unique?: boolean; name?: string } = {};
      if (definition.unique !== undefined) {
        options.unique = definition.unique;
      }
      if (definition.name !== undefined) {
        options.name = definition.name;
      }
      await collection.createIndex(definition.key, options);
    }
  }
}
