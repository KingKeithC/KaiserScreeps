import { Filters } from './Collections';

export interface RepairPriorityGroup {
  allowedStructures: StructureConstant[];
  callback: (room: Room, candidates: AnyStructure[]) => AnyStructure[];
}

const allStructureTypes: StructureConstant[] = [
  STRUCTURE_EXTENSION,
  STRUCTURE_RAMPART,
  STRUCTURE_ROAD,
  STRUCTURE_SPAWN,
  STRUCTURE_LINK,
  STRUCTURE_WALL,
  STRUCTURE_KEEPER_LAIR,
  STRUCTURE_CONTROLLER,
  STRUCTURE_STORAGE,
  STRUCTURE_TOWER,
  STRUCTURE_OBSERVER,
  STRUCTURE_POWER_BANK,
  STRUCTURE_POWER_SPAWN,
  STRUCTURE_EXTRACTOR,
  STRUCTURE_LAB,
  STRUCTURE_TERMINAL,
  STRUCTURE_CONTAINER,
  STRUCTURE_NUKER,
  STRUCTURE_FACTORY,
  STRUCTURE_INVADER_CORE,
  STRUCTURE_PORTAL,
];
const generalRepairStructureTypes = allStructureTypes.filter(
  structureType =>
    structureType !== STRUCTURE_RAMPART && structureType !== STRUCTURE_WALL && structureType !== STRUCTURE_ROAD,
);

/**
 * Finds the repair target that the tower can repair most effectively based on its range and repair power.
 *
 * Utility function to find the most effective repair target for the given tower from the list of candidates.
 *
 * @param tower
 * @param candidates
 * @returns
 */
export function FindMostEffectiveTowerRepair(tower: StructureTower, candidates: AnyStructure[]): AnyStructure | null {
  const mostEffective = candidates.reduce(
    (last, next) => {
      if (next.pos.roomName !== tower.pos.roomName) return last;
      const targetRange = tower.pos.getRangeTo(next);
      const falloff = Math.min(
        1,
        (TOWER_FALLOFF * Math.max(0, targetRange - TOWER_OPTIMAL_RANGE)) / TOWER_FALLOFF_RANGE,
      );
      const effectivePower = TOWER_POWER_REPAIR * (1 - falloff);
      if (!last || effectivePower > last.effectivePower) return { structure: next, effectivePower };
      return last;
    },
    undefined as { structure: AnyStructure; effectivePower: number } | undefined,
  );
  return mostEffective?.structure ?? null;
}

/**
 * Defines the repair priorities from most critical to least critical.
 *
 * Each priority group specifies which structure type it applies to,
 * and a callback that filters the candidates based on their condition.
 */
export const Priorities: RepairPriorityGroup[] = [
  {
    allowedStructures: generalRepairStructureTypes,
    callback: (_room, candidates) => candidates.filter(structure => structure.hits / structure.hitsMax < 0.5),
  },
  {
    allowedStructures: [STRUCTURE_ROAD],
    callback: (_room, candidates) => candidates.filter(structure => structure.hits / structure.hitsMax < 0.6),
  },
  {
    allowedStructures: [STRUCTURE_RAMPART, STRUCTURE_WALL],
    callback: (_room, candidates) =>
      candidates.filter(structure => structure.hits < 100_000 && Filters.Damaged(structure)),
  },
  {
    allowedStructures: [STRUCTURE_RAMPART],
    callback: (_room, candidates) =>
      candidates.filter(
        structure =>
          structure.hits < 1_000_000 &&
          Filters.Damaged(structure) &&
          structure.pos
            .lookFor(LOOK_STRUCTURES)
            .some(
              adjacent => adjacent.structureType !== STRUCTURE_ROAD && adjacent.structureType !== STRUCTURE_RAMPART,
            ),
      ),
  },
  {
    allowedStructures: allStructureTypes,
    callback: (room, candidates) =>
      room.memory.foreverRepair === true
        ? candidates.filter(structure => structure.hits / structure.hitsMax < 0.5)
        : [],
  },
];

export function GetHighestRepairPriority(room: Room, candidates: AnyStructure[]): AnyStructure[] | null {
  for (const priority of Priorities) {
    const filtered = candidates.filter(structure => priority.allowedStructures.includes(structure.structureType));
    const result = priority.callback(room, filtered);
    if (result.length > 0) return result;
  }
  return null;
}
