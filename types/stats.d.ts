/* eslint-disable camelcase */

export interface SchemaField {
  unit: 'ticks' | 'number' | 'cpu' | 'bytes';
  description: string;
  labelKeys?: readonly string[];
}

export type Schema<T extends object> = { [k in keyof T]: SchemaField };

export interface StatsFrame<S extends object> {
  schema: Schema<S>;
  data: S;
}

export type NumericRecord<TKey extends string = string> = Record<TKey, number>;
export type LabeledNumericRecord = Record<string, NumericRecord>;

// Every top-level key is one metric. Label values are nested map keys in schema.labelKeys order;
// the numeric leaves are the samples. Metrics without labels are plain numbers.
export interface ColonyStatsData {
  // Global Stats
  game_time_ticks: number;
  program_reset_time_ticks: number;

  // Performance
  cpu_bucket: number;
  cpu_used: number;
  cpu_limit: number;
  cpu_tick_limit: number;
  heap_stat_bytes: NumericRecord;

  // Account
  resource_amount: NumericRecord;
  visible_rooms_count: number;

  // Global Control Level
  gcl_level: number;
  gcl_progress: number;
  gcl_progress_total: number;

  // Global Power Level
  gpl_level: number;
  gpl_progress: number;
  gpl_progress_total: number;

  // Room
  hostile_creep_count: NumericRecord;
  dropped_energy_amount: NumericRecord;
  storage_capacity: NumericRecord;
  storage_energy: NumericRecord;
  spawn_energy: NumericRecord;
  source_energy: NumericRecord;
  spawn_energy_capacity: NumericRecord;
  container_energy: NumericRecord;
  creep_energy: NumericRecord;
  link_energy: NumericRecord;
  spawns_in_progress: NumericRecord;
  rcl_level: NumericRecord;
  rcl_progress: NumericRecord;
  rcl_progress_total: NumericRecord;

  // Room-Structure
  room_neutral_structure_count: LabeledNumericRecord;
  room_my_structure_count: LabeledNumericRecord;
  room_my_construction_site_count: LabeledNumericRecord;
  room_hostile_structure_count: LabeledNumericRecord;

  // Room-Event
  room_event_count_total: LabeledNumericRecord;
  room_event_amount_total: LabeledNumericRecord;

  // Role-Room
  role_room_quota: LabeledNumericRecord;
  role_room_assigned_creep_count: LabeledNumericRecord;
  role_room_lifetime_idle_ticks: LabeledNumericRecord;
  role_room_lifetime_stuck_ticks: LabeledNumericRecord;
  role_room_my_creep_count: LabeledNumericRecord;
}

export type ColonyStats = StatsFrame<ColonyStatsData>;
