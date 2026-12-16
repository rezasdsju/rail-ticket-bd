export { CatalogService } from './catalog.service.js';
export { createCatalogRouter, type CatalogRouterDependencies } from './catalog.routes.js';
export type { CatalogController } from './catalog.controller.js';
export { MongoCatalogRepository, type CatalogRepository } from './catalog.repository.js';
export {
  CATALOG_INDEX_SPECS,
  ensureCatalogIndexes,
  type IndexDefinition,
} from './catalog.indexes.js';
export type {
  DepartureRecord,
  OperatorDepartureDto,
  PaginationDto,
  RouteDto,
  RouteRecord,
  RouteStopDto,
  RouteStopRecord,
  ScheduleDto,
  ScheduleRecord,
  SearchDepartureDto,
  SearchResponseDto,
  SeatRecord,
  StationDto,
  StationRecord,
  TrainDto,
  TrainRecord,
} from './catalog.types.js';
export type {
  OperatorDeparturesQueryInput,
  RoutePatchInput,
  RouteStopWriteInput,
  RouteWriteInput,
  SchedulePatchInput,
  ScheduleWriteInput,
  SearchQueryInput,
  StationWriteInput,
  TrainPatchInput,
  TrainWriteInput,
} from './catalog.schemas.js';
